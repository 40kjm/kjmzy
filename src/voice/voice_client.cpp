#include "voice_client.hpp"
#include <algorithm>
#include <cstring>
#include <ws2tcpip.h>

namespace bg {

namespace {
WAVEFORMATEX makeFormat() {
    WAVEFORMATEX fmt;
    std::memset(&fmt, 0, sizeof(fmt));
    fmt.wFormatTag = WAVE_FORMAT_PCM;
    fmt.nChannels = 1;
    fmt.nSamplesPerSec = 16000;
    fmt.wBitsPerSample = 16;
    fmt.nBlockAlign = fmt.nChannels * fmt.wBitsPerSample / 8;
    fmt.nAvgBytesPerSec = fmt.nSamplesPerSec * fmt.nBlockAlign;
    fmt.cbSize = 0;
    return fmt;
}
} // namespace

VoiceClient::VoiceClient() {
    playEvent_ = CreateEventW(nullptr, FALSE, TRUE, nullptr);
    std::memset(inHeaders_, 0, sizeof(inHeaders_));
    std::memset(outHeaders_, 0, sizeof(outHeaders_));
}

VoiceClient::~VoiceClient() {
    stop();
    if (playEvent_) CloseHandle(playEvent_);
}

bool VoiceClient::start(const std::string& host, int port, const std::string& roomId,
                        const std::string& token, std::string& err) {
    if (active_.load()) return true;
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    addrinfo hints;
    std::memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    addrinfo* res = nullptr;
    if (getaddrinfo(host.c_str(), std::to_string(port).c_str(), &hints, &res) != 0 || !res) {
        err = "无法解析语音服务器：" + host;
        WSACleanup();
        return false;
    }
    sock_ = INVALID_SOCKET;
    for (addrinfo* rp = res; rp; rp = rp->ai_next) {
        sock_ = socket(rp->ai_family, rp->ai_socktype, rp->ai_protocol);
        if (sock_ == INVALID_SOCKET) continue;
        if (connect(sock_, rp->ai_addr, static_cast<int>(rp->ai_addrlen)) == 0) break;
        closesocket(sock_);
        sock_ = INVALID_SOCKET;
    }
    freeaddrinfo(res);
    if (sock_ == INVALID_SOCKET) {
        err = "无法连接语音服务器：" + host + ":" + std::to_string(port);
        WSACleanup();
        return false;
    }

    // 握手：'H' + roomIdLen + roomId + tokenLen + token
    std::string hello;
    hello.push_back('H');
    hello.push_back(static_cast<char>(std::min<size_t>(roomId.size(), 255)));
    hello += roomId.substr(0, 255);
    hello.push_back(static_cast<char>(std::min<size_t>(token.size(), 255)));
    hello += token.substr(0, 255);
    if (send(sock_, hello.data(), static_cast<int>(hello.size()), 0) == SOCKET_ERROR) {
        err = "语音握手失败";
        closesocket(sock_);
        WSACleanup();
        return false;
    }

    WAVEFORMATEX fmt = makeFormat();
    if (waveInOpen(&waveIn_, WAVE_MAPPER, &fmt,
                   reinterpret_cast<DWORD_PTR>(&VoiceClient::waveInCallback),
                   reinterpret_cast<DWORD_PTR>(this), CALLBACK_FUNCTION) != MMSYSERR_NOERROR) {
        err = "无法打开麦克风（检查设备与权限）";
        closesocket(sock_);
        WSACleanup();
        return false;
    }
    for (int i = 0; i < 4; ++i) {
        std::memset(&inHeaders_[i], 0, sizeof(WAVEHDR));
        inHeaders_[i].lpData = inBuffers_[i];
        inHeaders_[i].dwBufferLength = sizeof(inBuffers_[i]);
        waveInPrepareHeader(waveIn_, &inHeaders_[i], sizeof(WAVEHDR));
        waveInAddBuffer(waveIn_, &inHeaders_[i], sizeof(WAVEHDR));
    }
    if (waveOutOpen(&waveOut_, WAVE_MAPPER, &fmt,
                    reinterpret_cast<DWORD_PTR>(playEvent_), 0, CALLBACK_EVENT) != MMSYSERR_NOERROR) {
        err = "无法打开扬声器";
        waveInClose(waveIn_);
        waveIn_ = nullptr;
        closesocket(sock_);
        WSACleanup();
        return false;
    }
    for (int i = 0; i < 2; ++i) {
        std::memset(&outHeaders_[i], 0, sizeof(WAVEHDR));
        outHeaders_[i].lpData = outBuffers_[i];
        outHeaders_[i].dwBufferLength = sizeof(outBuffers_[i]);
        waveOutPrepareHeader(waveOut_, &outHeaders_[i], sizeof(WAVEHDR));
    }
    ResetEvent(playEvent_);
    running_ = true;
    active_ = true;
    waveInStart(waveIn_);
    recvThread_ = std::thread(&VoiceClient::recvLoop, this);
    playThread_ = std::thread(&VoiceClient::playLoop, this);
    return true;
}

void VoiceClient::stop() {
    if (!active_.exchange(false)) return;
    running_ = false;
    if (waveIn_) {
        waveInStop(waveIn_);
        waveInReset(waveIn_);
        for (int i = 0; i < 4; ++i) waveInUnprepareHeader(waveIn_, &inHeaders_[i], sizeof(WAVEHDR));
        waveInClose(waveIn_);
        waveIn_ = nullptr;
    }
    if (waveOut_) {
        waveOutReset(waveOut_);
        SetEvent(playEvent_);
        for (int i = 0; i < 2; ++i) waveOutUnprepareHeader(waveOut_, &outHeaders_[i], sizeof(WAVEHDR));
        waveOutClose(waveOut_);
        waveOut_ = nullptr;
    }
    if (sock_ != INVALID_SOCKET) {
        closesocket(sock_);
        sock_ = INVALID_SOCKET;
    }
    queueCv_.notify_all();
    if (recvThread_.joinable()) recvThread_.join();
    if (playThread_.joinable()) playThread_.join();
    WSACleanup();
}

std::string VoiceClient::lastSpeaker() const {
    std::lock_guard<std::mutex> lock(const_cast<std::mutex&>(queueMu_));
    return lastSpeaker_;
}

void CALLBACK VoiceClient::waveInCallback(HWAVEIN, UINT msg, DWORD_PTR instance,
                                          DWORD_PTR param1, DWORD_PTR) {
    if (msg != MM_WIM_DATA) return;
    VoiceClient* self = reinterpret_cast<VoiceClient*>(instance);
    WAVEHDR* hdr = reinterpret_cast<WAVEHDR*>(param1);
    if (!self || !hdr || !self->running_.load()) return;
    if (!self->muted_.load() && hdr->dwBytesRecorded > 0 && self->sock_ != INVALID_SOCKET) {
        std::string packet;
        packet.reserve(hdr->dwBytesRecorded + 1);
        packet.push_back('A');
        packet.append(hdr->lpData, hdr->dwBytesRecorded);
        send(self->sock_, packet.data(), static_cast<int>(packet.size()), 0);
    }
    waveInUnprepareHeader(self->waveIn_, hdr, sizeof(WAVEHDR));
    hdr->dwBytesRecorded = 0;
    hdr->dwFlags = 0;
    waveInPrepareHeader(self->waveIn_, hdr, sizeof(WAVEHDR));
    waveInAddBuffer(self->waveIn_, hdr, sizeof(WAVEHDR));
}

void CALLBACK VoiceClient::waveOutCallback(HWAVEOUT, UINT, DWORD_PTR, DWORD_PTR, DWORD_PTR) {}

void VoiceClient::recvLoop() {
    std::string pending;
    char buf[4096];
    while (running_.load()) {
        int got = recv(sock_, buf, sizeof(buf), 0);
        if (got <= 0) break;
        pending.append(buf, static_cast<size_t>(got));
        // 帧格式：'A' + nameLen(1) + name + PCM(640)
        while (pending.size() >= 3) {
            if (pending[0] != 'A') { pending.erase(0, 1); continue; }
            size_t nameLen = static_cast<unsigned char>(pending[1]);
            size_t headerLen = 2 + nameLen;
            const size_t framePcm = 640;
            if (pending.size() < headerLen + framePcm) break;
            std::string name = pending.substr(2, nameLen);
            std::string pcm = pending.substr(headerLen, framePcm);
            pending.erase(0, headerLen + framePcm);
            {
                std::lock_guard<std::mutex> lock(queueMu_);
                lastSpeaker_ = name;
                playQueue_.push_back(pcm);
                if (playQueue_.size() > 20) playQueue_.pop_front();
            }
            queueCv_.notify_one();
        }
    }
}

void VoiceClient::playLoop() {
    int idx = 0;
    while (running_.load()) {
        std::string pcm;
        {
            std::unique_lock<std::mutex> lock(queueMu_);
            queueCv_.wait(lock, [&]() { return !running_.load() || !playQueue_.empty(); });
            if (!running_.load()) break;
            pcm = playQueue_.front();
            playQueue_.pop_front();
        }
        if (WaitForSingleObject(playEvent_, 1000) != WAIT_OBJECT_0) continue;
        if (!running_.load() || !waveOut_) break;
        WAVEHDR* hdr = &outHeaders_[idx];
        idx ^= 1;
        waveOutUnprepareHeader(waveOut_, hdr, sizeof(WAVEHDR));
        size_t len = std::min<size_t>(pcm.size(), sizeof(outBuffers_[0]));
        std::memcpy(hdr->lpData, pcm.data(), len);
        hdr->dwBufferLength = static_cast<DWORD>(len);
        hdr->dwFlags = 0;
        waveOutPrepareHeader(waveOut_, hdr, sizeof(WAVEHDR));
        waveOutWrite(waveOut_, hdr, sizeof(WAVEHDR));
    }
}

} // namespace bg
