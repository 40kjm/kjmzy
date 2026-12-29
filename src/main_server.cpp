#include "games/selftest_game.hpp"
#include "http/http_server.hpp"
#include "meta.hpp"
#include "net/auto_setup.hpp"
#include "path_util.hpp"
#include "room_manager.hpp"
#include "voice/voice_relay.hpp"
#include <cstdio>
#include <cstdlib>
#include <string>

using namespace bg;

static std::string exeDir() {
    wchar_t path[MAX_PATH] = {0};
    GetModuleFileNameW(nullptr, path, MAX_PATH);
    std::wstring ws(path);
    size_t pos = ws.find_last_of(L"\\/");
    std::wstring dir = pos == std::wstring::npos ? ws : ws.substr(0, pos);
    return wideToUtf8(dir);
}

static int runSelfTest(const std::string& dataDir) {
    std::printf("=== %s %s 框架自检 ===\n", APP_NAME.c_str(), VERSION.c_str());
    auto check = [](bool cond, const char* label) {
        if (!cond) { std::printf("FAIL: %s\n", label); std::exit(1); }
        std::printf("  PASS  %s\n", label);
    };

    // 1. JSON 解析与序列化（含中文、转义、Unicode）
    Json j = Json::parse(u8"{\"名称\":\"科技喵\\u684c\\u6e38\",\"n\":12,\"arr\":[true,null,\"a\\nb\"]}");
    check(j["名称"].asString() == u8"科技喵桌游", "JSON 中文与 \\u 转义解析");
    check(Json::parse(j.dump())["n"].asInt() == 12, "JSON 序列化后往返一致");

    // 2. 插件与 AI 注册表
    check(GameRegistry::instance().create("selftest") != nullptr, "游戏插件自动注册");
    check(AiRegistry::instance().create("selftest") != nullptr, "服务端 AI 自动注册");
    check(GameRegistry::instance().catalog().size() == 1, "游戏目录数量正确");

    RoomManager rm(dataDir);
    Json a = rm.identify(Json::object());
    Json b = rm.identify(Json::object());
    std::string ta = a["token"].asString(), tb = b["token"].asString();
    std::string pa = a["player"]["id"].asString(), pb = b["player"]["id"].asString();
    check(!ta.empty() && ta != tb, "玩家身份与令牌生成");

    ApiResult cr = rm.createRoom(ta, Json::parse("{\"gameId\":\"selftest\"}"));
    check(cr.status == 200, "创建房间");
    std::string rid = cr.body["id"].asString();
    check(rm.joinRoom(rid, tb).status == 200, "第二位玩家加入房间");

    ApiResult bot = rm.addBot(rid, ta);
    check(bot.status == 200 && bot.body["players"].size() == 3, "房主添加服务端 AI 玩家");

    ApiResult started = rm.startGame(rid, ta, Json());
    check(started.status == 200 && started.body["status"].asString() == "playing", "房主开局");
    ApiResult first = rm.act(rid, ta, Json::parse("{\"type\":\"roll\"}"));
    check(first.status == 200 && first.body["gameView"]["currentPlayerId"].asString() == pb,
          "房主执行首回合行动并轮到第二位玩家");
    ApiResult second = rm.act(rid, tb, Json::parse("{\"type\":\"roll\"}"));
    check(second.status == 200, "第二位玩家行动");
    bool aiActed = false;
    for (const auto& e : second.body["log"].asArray()) {
        if (e["text"].asString().find("服务端AI") != std::string::npos) aiActed = true;
    }
    check(aiActed, "轮到 AI 时服务端自动接续行动");

    int guard = 0;
    while (rm.getView(rid, ta)["status"].asString() == "playing" && guard++ < 60) {
        Json cur = rm.getView(rid, ta);
        std::string actor = cur["gameView"]["currentPlayerId"].asString();
        std::string token = (actor == pa) ? ta : (actor == pb ? tb : "");
        if (!token.empty()) {
            ApiResult r = rm.act(rid, token, Json::parse("{\"type\":\"roll\"}"));
            if (r.status != 200) {
                std::printf("FAIL: 玩家行动返回 %d %s\n", r.status, r.body["error"].asString().c_str());
                return 1;
            }
            // 隐藏信息校验：A 看不到 B 的 secret，反之亦然
            Json va = rm.getView(rid, ta), vb = rm.getView(rid, tb);
            for (const auto& p : va["gameView"]["players"].asArray()) {
                if (p["id"].asString() != pa) check(p["secret"].asInt() == 0, "A 视图隐藏他人秘密字段");
            }
            for (const auto& p : vb["gameView"]["players"].asArray()) {
                if (p["id"].asString() != pb) check(p["secret"].asInt() == 0, "B 视图隐藏他人秘密字段");
            }
        } else {
            // AI 回合由服务端自动执行，推进检查计数避免死循环
            check(cur["gameView"]["yourTurn"].asBool() == false, "AI 回合自动在服务端执行");
            break;
        }
    }
    // 若上轮在 AI 回合中断，继续由人类玩家驱动直到结束
    while (rm.getView(rid, ta)["status"].asString() == "playing" && guard++ < 120) {
        Json cur = rm.getView(rid, ta);
        std::string actor = cur["gameView"]["currentPlayerId"].asString();
        std::string token = (actor == pa) ? ta : (actor == pb ? tb : "");
        if (token.empty()) { std::printf("FAIL: AI 未自动行动\n"); return 1; }
        ApiResult r = rm.act(rid, token, Json::parse("{\"type\":\"roll\"}"));
        if (r.status != 200) { std::printf("FAIL: 后续行动返回 %d %s\n", r.status, r.body["error"].asString().c_str()); return 1; }
    }
    Json done = rm.getView(rid, ta);
    check(done["status"].asString() == "finished", "对局正常结算");
    check(done["result"]["winners"].size() >= 1, "结算产生胜者");
    check(!done["result"]["summary"].asString().empty(), "结算摘要非空");

    ApiResult chat = rm.chat(rid, tb, u8"你好，科技喵桌游");
    check(chat.status == 200 && rm.getView(rid, ta)["chat"].size() == 1, "房间聊天同步");

    // 3. 发布流程：数据导出 / 导入
    Json snapshot = rm.exportSnapshot();
    std::string tmp = dataDir + "\\..\\_snapshot_check.json";
    check(writeFileUtf8(tmp, snapshot.dump()), "导出存档快照文件");
    std::string raw;
    check(readFileUtf8(tmp, raw), "读取存档快照文件");
    RoomManager rm2(dataDir);
    rm2.importSnapshot(Json::parse(raw));
    check(rm2.getView(rid, ta)["status"].asString() == "finished", "导出/导入后存档完整恢复");
    removeFileUtf8(tmp);

    std::printf("=== 全部通过 ===\n");
    return 0;
}

int main(int argc, char** argv) {
    std::string dataDir = exeDir() + "\\data";
    CreateDirectoryW(utf8ToWide(dataDir).c_str(), nullptr);
    if (!fileExistsUtf8(dataDir + "\\changelog.json")) {
        std::string fallback = ".\\data";
        if (fileExistsUtf8(fallback + "\\changelog.json")) dataDir = fallback;
    }

    std::string cmd = argc > 1 ? argv[1] : "--help";
    if (cmd == "--version") {
        std::printf("%s %s (%s)\n", APP_NAME.c_str(), VERSION.c_str(), VERSION_DATE.c_str());
        return 0;
    }
    if (cmd == "--selftest") return runSelfTest(dataDir);
    if (cmd == "--server") {
        int port = 3000, voicePort = 0;
        for (int i = 2; i < argc; ++i) {
            if (std::string(argv[i]) == "--port" && i + 1 < argc) port = std::atoi(argv[++i]);
            else if (std::string(argv[i]) == "--voice-port" && i + 1 < argc) voicePort = std::atoi(argv[++i]);
        }
        if (voicePort <= 0) voicePort = port + 1;
        RoomManager rm(dataDir);
        VoiceRelay voice(rm, voicePort);
        voice.start();
        startDiscoveryResponder(port, voicePort);
        HttpServer server(rm, port, voicePort);
        server.run();
        voice.stop();
        return 0;
    }
    if (cmd == "--export" && argc > 2) {
        RoomManager rm(dataDir);
        std::string content = rm.exportSnapshot().dumpPretty(2);
        if (!writeFileUtf8(argv[2], content)) {
            std::fprintf(stderr, "导出失败：无法写入 %s\n", argv[2]);
            return 1;
        }
        std::printf("已导出存档快照：%s\n", argv[2]);
        return 0;
    }
    if (cmd == "--import" && argc > 2) {
        std::string raw;
        if (!readFileUtf8(argv[2], raw)) {
            std::fprintf(stderr, "导入失败：无法读取 %s\n", argv[2]);
            return 1;
        }
        try {
            RoomManager rm(dataDir);
            rm.importSnapshot(Json::parse(raw));
            std::printf("已导入存档快照：%s\n", argv[2]);
            return 0;
        } catch (const std::exception& e) {
            std::fprintf(stderr, "导入失败：%s\n", e.what());
            return 1;
        }
    }
    std::printf("%s %s\n", APP_NAME.c_str(), VERSION.c_str());
    std::printf("用法：\n");
    std::printf("  TechMeowBoardGame.exe [--connect http://host:port]   启动桌面端（自动联机与语音，无需设置）\n");
    std::printf("  BoardGameServer.exe --server [--port 3000]         启动 C++ HTTP 后端（联机/AI/更新包）\n");
    std::printf("  BoardGameServer.exe --selftest                     运行框架自检\n");
    std::printf("  BoardGameServer.exe --export <file> / --import <file>  发布前后导出/导入存档\n");
    std::printf("  BoardGameServer.exe --version                      查看版本\n");
    return 0;
}
