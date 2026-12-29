#include "room_manager.hpp"
#include "meta.hpp"
#include "path_util.hpp"
#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iomanip>
#include <random>
#include <sstream>

namespace bg {

RoomManager::RoomManager(const std::string& dataDir) : dataDir_(dataDir) {
    dataFile_ = dataDir_ + "\\room_data.json";
    load();
}

void RoomManager::load() {
    std::string raw;
    if (!readFileUtf8(dataFile_, raw)) {
        data_ = Json::object();
        data_["players"] = Json::object();
        data_["rooms"] = Json::object();
        data_["lobbyChat"] = Json::array();
        return;
    }
    try {
        data_ = Json::parse(raw);
        if (!data_.isObject()) throw std::runtime_error("root not object");
        if (!data_.has("players")) data_["players"] = Json::object();
        if (!data_.has("rooms")) data_["rooms"] = Json::object();
        if (!data_.has("lobbyChat")) data_["lobbyChat"] = Json::array();
    } catch (const std::exception& e) {
        std::fprintf(stderr, "[room_manager] 存档损坏(%s)，已重建空数据\n", e.what());
        data_ = Json::object();
        data_["players"] = Json::object();
        data_["rooms"] = Json::object();
        data_["lobbyChat"] = Json::array();
    }
}

void RoomManager::save() const {
    std::string tmp = dataFile_ + ".tmp";
    if (!writeFileUtf8(tmp, data_.dumpPretty(2))) {
        throw ApiError(500, "无法写入存档文件：" + tmp);
    }
    if (fileExistsUtf8(dataFile_)) removeFileUtf8(dataFile_);
    if (!renameFileUtf8(tmp, dataFile_)) throw ApiError(500, "存档替换失败");
}

long long RoomManager::nowMs() {
    return static_cast<long long>(
        std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count());
}

std::string RoomManager::randomHex(int bytes) {
    static std::mt19937 rng(std::random_device{}());
    std::ostringstream os;
    os << std::hex << std::setfill('0');
    for (int i = 0; i < bytes; ++i) os << std::setw(2) << (rng() & 0xFF);
    return os.str();
}

std::string RoomManager::cleanName(const std::string& raw, size_t maxLen) {
    std::string out;
    bool prevSpace = false;
    for (unsigned char c : raw) {
        if (c < 0x20) continue;
        if (c == ' ' || c == '\t') {
            if (!prevSpace && !out.empty()) { out.push_back(' '); prevSpace = true; }
            continue;
        }
        prevSpace = false;
        out.push_back(static_cast<char>(c));
        if (out.size() >= maxLen) break;
    }
    while (!out.empty() && out.back() == ' ') out.pop_back();
    return out;
}

void RoomManager::notify() const {
    if (observer_) observer_();
}

std::string RoomManager::requirePlayer(const std::string& token) const {
    if (token.empty() || !players().has(token)) {
        throw ApiError(401, "身份无效，请重新设置昵称");
    }
    return players()[token]["id"].asString();
}

std::string RoomManager::playerId(const std::string& token) const {
    if (token.empty() || !players().has(token)) return "";
    return players()[token]["id"].asString();
}

Json RoomManager::identify(const Json& req) {
    std::string token = req["token"].asString();
    std::string clean = cleanName(req["name"].asString());
    if (!token.empty() && players().has(token)) {
        if (!clean.empty() && clean != players()[token]["name"].asString()) {
            players()[token]["name"] = clean;
            save();
        }
        Json res = Json::object();
        res["token"] = token;
        res["player"] = players()[token];
        return res;
    }
    token = randomHex(16);
    Json p = Json::object();
    p["id"] = "P" + randomHex(4);
    for (auto& c : p["id"].asString()) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    p["name"] = clean.empty() ? ("玩家" + randomHex(1)) : clean;
    p["createdAt"] = nowMs();
    players()[token] = p;
    save();
    Json res = Json::object();
    res["token"] = token;
    res["player"] = p;
    return res;
}

Json RoomManager::listRooms() const {
    Json list = Json::array();
    std::vector<std::pair<long long, Json>> items;
    for (const auto& kv : rooms().asObject()) {
        const Json& r = kv.second;
        Json item = Json::object();
        item["id"] = r["id"];
        item["name"] = r["name"];
        item["gameId"] = r["gameId"];
        auto game = GameRegistry::instance().create(r["gameId"].asString());
        item["gameName"] = game ? game->name() : r["gameId"].asString();
        item["hostId"] = r["hostId"];
        item["status"] = r["status"];
        item["playerCount"] = static_cast<int>(r["players"].size());
        item["maxPlayers"] = r["maxPlayers"];
        item["updatedAt"] = r["updatedAt"];
        items.push_back({r["updatedAt"].asInt(), item});
    }
    std::sort(items.begin(), items.end(), [](const std::pair<long long, Json>& a,
                                             const std::pair<long long, Json>& b) {
        return a.first > b.first;
    });
    for (const auto& it : items) list.push_back(it.second);
    return list;
}

void RoomManager::pushLog(Json& room, const std::string& type, const std::string& text) {
    Json entry = Json::object();
    entry["ts"] = nowMs();
    entry["type"] = type;
    entry["text"] = text;
    room["log"].push_back(entry);
    if (room["log"].size() > 300) {
        std::vector<Json> v = room["log"].asArray();
        room["log"] = Json::array();
        for (size_t i = v.size() - 300; i < v.size(); ++i) room["log"].push_back(v[i]);
    }
    room["seq"] = room["seq"].asInt() + 1;
    room["updatedAt"] = nowMs();
}

Json RoomManager::getView(const std::string& roomId, const std::string& token) const {
    std::string me = requirePlayer(token);
    if (!rooms().has(roomId)) throw ApiError(404, "房间不存在");
    const Json& r = rooms()[roomId];
    auto game = GameRegistry::instance().create(r["gameId"].asString());
    Json view = Json::object();
    view["id"] = r["id"];
    view["name"] = r["name"];
    view["gameId"] = r["gameId"];
    view["gameName"] = game ? game->name() : r["gameId"].asString();
    view["hostId"] = r["hostId"];
    view["status"] = r["status"];
    view["players"] = r["players"];
    view["maxPlayers"] = r["maxPlayers"];
    view["options"] = r["options"];
    view["viewerId"] = me;
    view["seq"] = r["seq"];
    view["log"] = r["log"];
    view["chat"] = r["chat"];
    view["gameView"] = Json();
    view["uiSpec"] = Json();
    view["result"] = Json();

    bool member = false;
    for (const auto& p : r["players"].asArray()) if (p["id"].asString() == me) member = true;
    view["isMember"] = member;

    if (!r["state"].isNull() && game) {
        try {
            Json gv = game->getView(r["state"], me);
            view["gameView"] = gv;
            view["uiSpec"] = game->uiSpec(gv, me);
        } catch (const std::exception& e) {
            view["gameView"] = Json::object();
            view["gameView"]["error"] = std::string("视图生成失败：") + e.what();
        }
        if (r["status"].asString() == "finished") {
            try { view["result"] = game->getResult(r["state"]); } catch (...) {}
        }
    }
    return view;
}

ApiResult RoomManager::createRoom(const std::string& token, const Json& req) {
    try {
        std::string me = requirePlayer(token);
        std::string gameId = req["gameId"].asString();
        auto game = GameRegistry::instance().create(gameId);
        if (!game) return ApiResult::fail(400, "未注册的游戏：" + gameId);
        std::string name = cleanName(req["name"].asString());
        if (name.empty()) name = game->name() + " · " + players()[token]["name"].asString() + "的房间";

        std::string id;
        do { id = randomHex(3); } while (rooms().has(id));
        for (auto& c : id) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));

        Json room = Json::object();
        room["id"] = id;
        room["name"] = name;
        room["gameId"] = gameId;
        room["hostId"] = me;
        room["status"] = "waiting";
        room["players"] = Json::array();
        Json host = Json::object();
        host["id"] = me;
        host["name"] = players()[token]["name"].asString();
        host["ready"] = true;
        room["players"].push_back(host);
        room["maxPlayers"] = game->maxPlayers();
        room["options"] = req["options"].isObject() ? req["options"] : Json::object();
        room["state"] = Json();
        room["log"] = Json::array();
        room["chat"] = Json::array();
        room["seq"] = 0;
        room["createdAt"] = nowMs();
        room["updatedAt"] = nowMs();
        pushLog(room, "system", players()[token]["name"].asString() + " 创建了房间「" + name + "」");
        rooms()[id] = room;
        save();
        notify();
        return ApiResult::ok(getView(id, token));
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    }
}

ApiResult RoomManager::joinRoom(const std::string& roomId, const std::string& token) {
    try {
        std::string me = requirePlayer(token);
        if (!rooms().has(roomId)) return ApiResult::fail(404, "房间不存在");
        Json& r = rooms()[roomId];
        for (const auto& p : r["players"].asArray()) {
            if (p["id"].asString() == me) return ApiResult::ok(getView(roomId, token));
        }
        if (r["status"].asString() != "waiting") return ApiResult::fail(409, "对局已开始，无法加入");
        if (r["players"].size() >= static_cast<size_t>(r["maxPlayers"].asInt())) {
            return ApiResult::fail(409, "房间已满");
        }
        Json p = Json::object();
        p["id"] = me;
        p["name"] = players()[token]["name"].asString();
        p["ready"] = false;
        r["players"].push_back(p);
        pushLog(r, "system", p["name"].asString() + " 加入房间");
        save();
        notify();
        return ApiResult::ok(getView(roomId, token));
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    }
}

ApiResult RoomManager::leaveRoom(const std::string& roomId, const std::string& token) {
    try {
        std::string me = requirePlayer(token);
        if (!rooms().has(roomId)) return ApiResult::fail(404, "房间不存在");
        Json& r = rooms()[roomId];
        std::vector<Json> playersList = r["players"].asArray();
        auto it = std::find_if(playersList.begin(), playersList.end(),
                               [&](const Json& p) { return p["id"].asString() == me; });
        if (it == playersList.end()) return ApiResult::ok(Json(true));
        if (r["status"].asString() == "playing") return ApiResult::fail(409, "对局进行中，不能离场");
        playersList.erase(it);
        r["players"] = Json::array();
        for (const auto& p : playersList) r["players"].push_back(p);
        pushLog(r, "system", players()[token]["name"].asString() + " 离开房间");
        if (playersList.empty()) {
            rooms().asObject().erase(roomId);
        } else if (r["hostId"].asString() == me) {
            r["hostId"] = playersList.front()["id"];
            pushLog(r, "system", "房主转移给 " + playersList.front()["name"].asString());
        }
        save();
        notify();
        Json ok = Json::object();
        ok["ok"] = true;
        return ApiResult::ok(ok);
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    }
}

ApiResult RoomManager::startGame(const std::string& roomId, const std::string& token, const Json& options) {
    try {
        std::string me = requirePlayer(token);
        if (!rooms().has(roomId)) return ApiResult::fail(404, "房间不存在");
        Json& r = rooms()[roomId];
        auto game = GameRegistry::instance().create(r["gameId"].asString());
        if (!game) return ApiResult::fail(400, "游戏插件丢失");
        if (r["hostId"].asString() != me) return ApiResult::fail(403, "只有房主可以开局");
        if (r["status"].asString() != "waiting") return ApiResult::fail(409, "对局已开始");
        if (static_cast<int>(r["players"].size()) < game->minPlayers()) {
            return ApiResult::fail(400, "至少需要 " + std::to_string(game->minPlayers()) + " 名玩家");
        }
        if (!options.isNull()) {
            for (const auto& kv : options.asObject()) r["options"][kv.first] = kv.second;
        }
        Json seats = Json::array();
        int seat = 1;
        for (const auto& p : r["players"].asArray()) {
            Json sp = p;
            sp["seat"] = seat++;
            seats.push_back(sp);
        }
        r["state"] = game->createInitialState(seats, r["options"]);
        r["status"] = "playing";
        pushLog(r, "system", game->name() + " 开始，共 " + std::to_string(static_cast<int>(seats.size())) + " 人");
        save();
        notify();
        runBots(roomId);
        return ApiResult::ok(getView(roomId, token));
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    } catch (const std::exception& e) {
        return ApiResult::fail(400, e.what());
    }
}

ApiResult RoomManager::act(const std::string& roomId, const std::string& token, const Json& action) {
    try {
        std::string me = requirePlayer(token);
        if (!action.isObject() || !action["type"].isString()) {
            return ApiResult::fail(400, "action.type 必须是字符串");
        }
        if (!rooms().has(roomId)) return ApiResult::fail(404, "房间不存在");
        Json& r = rooms()[roomId];
        auto game = GameRegistry::instance().create(r["gameId"].asString());
        if (!game) return ApiResult::fail(400, "游戏插件丢失");
        if (r["status"].asString() != "playing") return ApiResult::fail(409, "对局未在进行中");
        bool member = false;
        for (const auto& p : r["players"].asArray()) if (p["id"].asString() == me) member = true;
        if (!member) return ApiResult::fail(403, "你不在该房间中");

        ActionContext ctx;
        ctx.playerId = me;
        ctx.players.clear();
        int seat = 1;
        for (const auto& p : r["players"].asArray()) {
            PlayerInfo pi;
            pi.id = p["id"].asString();
            pi.name = p["name"].asString();
            pi.seat = seat++;
            ctx.players.push_back(pi);
        }
        ctx.roomMeta = r;
        Json next = game->applyAction(r["state"], action, ctx);
        r["state"] = next;
        pushLog(r, "action", players()[token]["name"].asString() + " 执行了 " + action["type"].asString());
        if (game->isFinished(next)) {
            r["status"] = "finished";
            Json result = game->getResult(next);
            pushLog(r, "system", "对局结束：" + result["summary"].asString("暂无结算说明"));
        }
        save();
        notify();
        runBots(roomId);
        return ApiResult::ok(getView(roomId, token));
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    } catch (const std::exception& e) {
        return ApiResult::fail(400, e.what());
    }
}

ApiResult RoomManager::chat(const std::string& roomId, const std::string& token, const std::string& text) {
    try {
        std::string me = requirePlayer(token);
        std::string clean = cleanName(text, 300);
        if (clean.empty()) return ApiResult::fail(400, "消息不能为空");
        if (!rooms().has(roomId)) return ApiResult::fail(404, "房间不存在");
        Json& r = rooms()[roomId];
        bool member = false;
        for (const auto& p : r["players"].asArray()) if (p["id"].asString() == me) member = true;
        if (!member) return ApiResult::fail(403, "只有房间内玩家可发言");
        Json msg = Json::object();
        msg["ts"] = nowMs();
        msg["playerId"] = me;
        msg["name"] = players()[token]["name"].asString();
        msg["text"] = clean;
        r["chat"].push_back(msg);
        if (r["chat"].size() > 200) {
            std::vector<Json> v = r["chat"].asArray();
            r["chat"] = Json::array();
            for (size_t i = v.size() - 200; i < v.size(); ++i) r["chat"].push_back(v[i]);
        }
        r["updatedAt"] = nowMs();
        save();
        notify();
        Json ok = Json::object();
        ok["ok"] = true;
        return ApiResult::ok(ok);
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    }
}

ApiResult RoomManager::addBot(const std::string& roomId, const std::string& token,
                              const std::string& aiId) {
    try {
        std::string me = requirePlayer(token);
        if (!rooms().has(roomId)) return ApiResult::fail(404, "房间不存在");
        Json& r = rooms()[roomId];
        if (r["hostId"].asString() != me) return ApiResult::fail(403, "只有房主可以添加 AI 玩家");
        if (r["status"].asString() != "waiting") return ApiResult::fail(409, "只能在对局开始前添加 AI");
        std::string gameId = r["gameId"].asString();
        (void)aiId; // 每款桌游当前注册一个服务端 AI；可扩展为按 aiId 选择难度
        auto ai = AiRegistry::instance().create(gameId);
        if (!ai) return ApiResult::fail(400, "该桌游暂无服务端 AI 实现");
        if (static_cast<int>(r["players"].size()) >= r["maxPlayers"].asInt()) {
            return ApiResult::fail(409, "房间已满");
        }
        std::string botToken = "BOT_" + randomHex(8);
        Json bot = Json::object();
        bot["id"] = "B" + randomHex(4);
        for (auto& c : bot["id"].asString()) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        bot["name"] = ai->name() + "·AI";
        bot["createdAt"] = nowMs();
        bot["isBot"] = true;
        bot["botAi"] = ai->gameId();
        players()[botToken] = bot;

        Json seat = Json::object();
        seat["id"] = bot["id"];
        seat["name"] = bot["name"];
        seat["ready"] = true;
        seat["isBot"] = true;
        seat["botAi"] = ai->gameId();
        r["players"].push_back(seat);
        pushLog(r, "system", "房主添加了 " + bot["name"].asString() + "（服务端 AI）");
        save();
        notify();
        return ApiResult::ok(getView(roomId, token));
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    }
}

void RoomManager::runBots(const std::string& roomId) {
    // AI 决策与行动全部在服务端执行；客户端只收到行动后的视图
    bool any = false;
    for (int step = 0; step < 60; ++step) {
        if (!rooms().has(roomId)) return;
        Json& r = rooms()[roomId];
        if (r["status"].asString() != "playing") return;
        auto game = GameRegistry::instance().create(r["gameId"].asString());
        if (!game) return;

        bool acted = false;
        for (const auto& seat : r["players"].asArray()) {
            if (!seat["isBot"].asBool()) continue;
            std::string botId = seat["id"].asString();
            Json botView = game->getView(r["state"], botId);
            if (!botView["yourTurn"].asBool()) continue;
            auto ai = AiRegistry::instance().create(seat["botAi"].asString());
            if (!ai) continue;
            ActionContext ctx;
            ctx.playerId = botId;
            ctx.roomMeta = r;
            int s = 1;
            for (const auto& p : r["players"].asArray()) {
                PlayerInfo pi;
                pi.id = p["id"].asString();
                pi.name = p["name"].asString();
                pi.seat = s++;
                ctx.players.push_back(pi);
            }
            try {
                Json action = ai->decide(botView, botId);
                Json next = game->applyAction(r["state"], action, ctx);
                r["state"] = next;
                pushLog(r, "action", seat["name"].asString() + "（服务端AI）执行了 " +
                         action["type"].asString());
                if (game->isFinished(next)) {
                    r["status"] = "finished";
                    Json result = game->getResult(next);
                    pushLog(r, "system", "对局结束：" + result["summary"].asString("暂无结算说明"));
                }
                acted = true;
                break;
            } catch (const std::exception& e) {
                pushLog(r, "system", seat["name"].asString() + " AI 决策失败：" + e.what());
                r["status"] = "finished";
                acted = true;
                break;
            }
        }
        if (!acted) break;
        any = true;
    }
    if (any) {
        save();
        notify();
    }
}

ApiResult RoomManager::lobbyChat(const std::string& token, const std::string& text) {
    try {
        std::string me = requirePlayer(token);
        std::string clean = cleanName(text, 300);
        if (clean.empty()) return ApiResult::fail(400, "消息不能为空");
        Json msg = Json::object();
        msg["ts"] = nowMs();
        msg["playerId"] = me;
        msg["name"] = players()[token]["name"].asString();
        msg["text"] = clean;
        data_["lobbyChat"].push_back(msg);
        if (data_["lobbyChat"].size() > 300) {
            std::vector<Json> v = data_["lobbyChat"].asArray();
            data_["lobbyChat"] = Json::array();
            for (size_t i = v.size() - 300; i < v.size(); ++i) data_["lobbyChat"].push_back(v[i]);
        }
        save();
        notify();
        Json ok = Json::object();
        ok["ok"] = true;
        return ApiResult::ok(ok);
    } catch (const ApiError& e) {
        return ApiResult::fail(e.status, e.what());
    }
}

Json RoomManager::getLobbyChat() const {
    return data_["lobbyChat"];
}

Json RoomManager::getCatalog() const {
    std::string raw;
    if (!readFileUtf8(dataDir_ + "\\game_catalog.json", raw)) return Json::array();
    try {
        Json cat = Json::parse(raw);
        return cat["games"];
    } catch (...) { return Json::array(); }
}

Json RoomManager::exportSnapshot() const {
    Json snap = Json::object();
    snap["app"] = APP_NAME;
    snap["version"] = VERSION;
    snap["exportedAt"] = nowMs();
    snap["data"] = data_;
    std::string raw;
    if (readFileUtf8(dataDir_ + "\\changelog.json", raw)) {
        try { snap["changelog"] = Json::parse(raw); } catch (...) {}
    }
    return snap;
}

void RoomManager::importSnapshot(const Json& snapshot) {
    if (!snapshot.isObject() || !snapshot["data"].isObject()) {
        throw ApiError(400, "快照格式非法");
    }
    Json d = snapshot["data"];
    if (!d.has("players")) d["players"] = Json::object();
    if (!d.has("rooms")) d["rooms"] = Json::object();
    if (!d.has("lobbyChat")) d["lobbyChat"] = Json::array();
    data_ = d;
    save();
    if (snapshot.has("changelog")) {
        writeFileUtf8(dataDir_ + "\\changelog.json", snapshot["changelog"].dumpPretty(2));
    }
    notify();
}

Json RoomManager::getChangelog() const {
    std::string raw;
    if (!readFileUtf8(dataDir_ + "\\changelog.json", raw)) return Json::object();
    try { return Json::parse(raw); } catch (...) { return Json::object(); }
}

} // namespace bg
