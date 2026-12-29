#pragma once
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <winsock2.h>
#include <mmsystem.h>
#pragma comment(lib, "winmm.lib")
#pragma comment(lib, "ws2_32.lib")

namespace bg {

/** 桌面端实时语音：WinMM 采集/播放 + TCP 帧收发，纯 C++ 无外部 SDK */
class VoiceClient {
public:
    VoiceClient();
    ~VoiceClient();

    bool start(const std::string& host, int port, const std::string& roomId,
               const std::string& token, std::string& err);
    void stop();
    void setMuted(bool muted) { muted_.store(muted); }
    bool muted() const { return muted_.load(); }
    bool active() const { return active_.load(); }
    std::string lastSpeaker() const;

private:
    static void CALLBACK waveInCallback(HWAVEIN, UINT, DWORD_PTR instance, DWORD_PTR, DWORD_PTR);
    static void CALLBACK waveOutCallback(HWAVEOUT, UINT, DWORD_PTR, DWORD_PTR, DWORD_PTR);

    void recvLoop();
    void playLoop();

    SOCKET sock_ = INVALID_SOCKET;
    HWAVEIN waveIn_ = nullptr;
    HWAVEOUT waveOut_ = nullptr;
    WAVEHDR inHeaders_[4];
    char inBuffers_[4][640]; // 20ms @ 16kHz mono 16bit
    WAVEHDR outHeaders_[2];
    char outBuffers_[2][4096];
    HANDLE playEvent_ = nullptr;
    std::atomic<bool> running_{false};
    std::atomic<bool> muted_{false};
    std::atomic<bool> active_{false};
    std::thread recvThread_;
    std::thread playThread_;
    std::mutex queueMu_;
    std::condition_variable queueCv_;
    std::deque<std::string> playQueue_;
    std::string lastSpeaker_;
};

} // namespace bg
