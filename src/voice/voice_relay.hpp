#pragma once
#include "../room_manager.hpp"
#include <atomic>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <winsock2.h>

namespace bg {

/**
 * 实时语音中继（服务端）：WinSock2 TCP，客户端把 16kHz/16bit 单声道 PCM 帧推上来，
 * 服务端按房间广播给其他成员。纯 C++ 实现，不需要 SDK 或第三方 key。
 */
class VoiceRelay {
public:
    VoiceRelay(RoomManager& rm, int port);
    void start();
    void stop();

private:
    struct Peer {
        SOCKET sock = INVALID_SOCKET;
        std::string roomId;
        std::string senderId;
    };

    RoomManager& rm_;
    int port_;
    std::atomic<bool> running_{false};
    SOCKET listen_ = INVALID_SOCKET;
    std::thread acceptThread_;
    std::vector<Peer> peers_;
    std::mutex mu_;

    void acceptLoop();
    void clientLoop(SOCKET sock);
    void broadcast(const std::string& roomId, const std::string& senderId,
                   const std::string& pcm, SOCKET exclude);
    void removePeer(SOCKET sock);
};

} // namespace bg
