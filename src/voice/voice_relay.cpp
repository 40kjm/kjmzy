#include "voice_relay.hpp"
#include <cstdio>
#include <cstring>
#include <winsock2.h>
#include <ws2tcpip.h>
#pragma comment(lib, "ws2_32.lib")

namespace bg {

VoiceRelay::VoiceRelay(RoomManager& rm, int port) : rm_(rm), port_(port) {}

void VoiceRelay::start() {
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    listen_ = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listen_ == INVALID_SOCKET) return;
    int yes = 1;
    setsockopt(listen_, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&yes), sizeof(yes));
    sockaddr_in addr;
    std::memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = INADDR_ANY;
    addr.sin_port = htons(static_cast<u_short>(port_));
    if (bind(listen_, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR ||
        listen(listen_, 32) == SOCKET_ERROR) {
        std::fprintf(stderr, "[voice] 端口 %d 绑定失败\n", port_);
        closesocket(listen_);
        listen_ = INVALID_SOCKET;
        return;
    }
    running_ = true;
    acceptThread_ = std::thread(&VoiceRelay::acceptLoop, this);
    std::printf("[voice] 实时语音中继已启动：端口 %d\n", port_);
    std::fflush(stdout);
}

void VoiceRelay::stop() {
    running_ = false;
    if (listen_ != INVALID_SOCKET) {
        closesocket(listen_);
        listen_ = INVALID_SOCKET;
    }
    if (acceptThread_.joinable()) acceptThread_.join();
    std::lock_guard<std::mutex> lock(mu_);
    for (const auto& p : peers_) closesocket(p.sock);
    peers_.clear();
}

void VoiceRelay::acceptLoop() {
    while (running_) {
        SOCKET c = accept(listen_, nullptr, nullptr);
        if (c == INVALID_SOCKET) break;
        int timeout = 15000;
        setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));
        std::thread(&VoiceRelay::clientLoop, this, c).detach();
    }
}

void VoiceRelay::removePeer(SOCKET sock) {
    std::lock_guard<std::mutex> lock(mu_);
    for (auto it = peers_.begin(); it != peers_.end(); ++it) {
        if (it->sock == sock) { peers_.erase(it); break; }
    }
    closesocket(sock);
}

void VoiceRelay::broadcast(const std::string& roomId, const std::string& senderId,
                           const std::string& pcm, SOCKET exclude) {
    std::string packet;
    packet.push_back('A');
    packet.push_back(static_cast<char>(senderId.size() & 0xFF));
    packet += senderId;
    packet += pcm;
    std::lock_guard<std::mutex> lock(mu_);
    for (const auto& p : peers_) {
        if (p.sock == exclude || p.roomId != roomId) continue;
        if (send(p.sock, packet.data(), static_cast<int>(packet.size()), 0) == SOCKET_ERROR) {
            // 对端断开时忽略，clientLoop 会清理
        }
    }
}

void VoiceRelay::clientLoop(SOCKET sock) {
    // 握手：'H' + roomIdLen(1) + roomId + tokenLen(1) + token
    char head[2];
    int n = recv(sock, head, 2, 0);
    if (n != 2 || head[0] != 'H') { removePeer(sock); return; }
    size_t roomLen = static_cast<unsigned char>(head[1]);
    std::string roomId(roomLen, '\0');
    if (roomLen > 0 && recv(sock, &roomId[0], static_cast<int>(roomLen), 0) != static_cast<int>(roomLen)) {
        removePeer(sock); return;
    }
    char tLenBuf[1];
    if (recv(sock, tLenBuf, 1, 0) != 1) { removePeer(sock); return; }
    size_t tokenLen = static_cast<unsigned char>(tLenBuf[0]);
    std::string token(tokenLen, '\0');
    if (tokenLen > 0 && recv(sock, &token[0], static_cast<int>(tokenLen), 0) != static_cast<int>(tokenLen)) {
        removePeer(sock); return;
    }
    std::string senderId = "匿名";
    if (!token.empty()) {
        try {
            Json req = Json::object();
            req["token"] = token;
            Json res = rm_.identify(req);
            senderId = res["player"]["name"].asString(senderId);
        } catch (...) {}
    }

    Peer peer;
    peer.sock = sock;
    peer.roomId = roomId;
    peer.senderId = senderId.substr(0, 60);
    {
        std::lock_guard<std::mutex> lock(mu_);
        peers_.push_back(peer);
    }

    char buf[4096];
    while (running_) {
        int got = recv(sock, buf, sizeof(buf), 0);
        if (got <= 0) break;
        if (buf[0] != 'A' || got < 2) continue;
        broadcast(roomId, peer.senderId, std::string(buf + 1, static_cast<size_t>(got - 1)), sock);
    }
    removePeer(sock);
}

} // namespace bg
