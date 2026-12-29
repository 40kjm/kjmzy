#pragma once
#include "../room_manager.hpp"

namespace bg {

/** 可选局域网后端：WinSock2 单端口 HTTP/1.1 服务，暴露与桌面端相同的 RoomManager */
class HttpServer {
public:
    HttpServer(RoomManager& roomManager, int port, int voicePort = 0);
    void run(); // 阻塞运行，直到进程结束

private:
    RoomManager& rm_;
    int port_;
    int voicePort_;
    void handleClient(void* socketArg);
    Json dispatch(const std::string& method, const std::string& path,
                  const std::string& query, const std::string& body,
                  const std::string& token);
};

} // namespace bg
