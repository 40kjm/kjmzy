#pragma once
#include "game.hpp"
#include <functional>
#include <string>

namespace bg {

struct ApiError : std::runtime_error {
    int status;
    ApiError(int s, const std::string& msg) : std::runtime_error(msg), status(s) {}
};

struct ApiResult {
    int status;
    Json body;
    ApiResult(int s = 200, const Json& b = Json()) : status(s), body(b) {}
    static ApiResult ok(const Json& b) { return ApiResult(200, b); }
    static ApiResult fail(int s, const std::string& msg) {
        Json j = Json::object();
        j["error"] = msg;
        return ApiResult(s, j);
    }
};

/**
 * 与具体桌游完全解耦的房间/身份/回合/聊天/存档管理器。
 * 桌面端直接调用；HTTP 后端把同一实例暴露到局域网。
 */
class RoomManager {
public:
    explicit RoomManager(const std::string& dataDir);
    void load();
    void save() const;
    void setObserver(std::function<void()> fn) { observer_ = fn; }

    Json identify(const Json& req);
    std::string playerId(const std::string& token) const;
    Json listRooms() const;
    Json getView(const std::string& roomId, const std::string& token) const;
    Json getChangelog() const;

    ApiResult createRoom(const std::string& token, const Json& req);
    ApiResult joinRoom(const std::string& roomId, const std::string& token);
    ApiResult leaveRoom(const std::string& roomId, const std::string& token);
    ApiResult startGame(const std::string& roomId, const std::string& token, const Json& options);
    ApiResult act(const std::string& roomId, const std::string& token, const Json& action);
    ApiResult chat(const std::string& roomId, const std::string& token, const std::string& text);
    ApiResult addBot(const std::string& roomId, const std::string& token, const std::string& aiId = "");
    void runBots(const std::string& roomId);
    ApiResult lobbyChat(const std::string& token, const std::string& text);
    Json getLobbyChat() const;
    Json getCatalog() const;

    Json exportSnapshot() const;
    void importSnapshot(const Json& snapshot);

private:
    std::string dataDir_;
    std::string dataFile_;
    Json data_;
    std::function<void()> observer_;

    const Json& rooms() const { return data_["rooms"]; }
    Json& rooms() { return data_["rooms"]; }
    const Json& players() const { return data_["players"]; }
    Json& players() { return data_["players"]; }
    std::string requirePlayer(const std::string& token) const;
    static std::string cleanName(const std::string& raw, size_t maxLen = 16);
    static long long nowMs();
    static std::string randomHex(int bytes);
    void pushLog(Json& room, const std::string& type, const std::string& text);
    void notify() const;
};

} // namespace bg
