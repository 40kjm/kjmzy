// 发版前自检：版本一致性、更新日志、脱敏扫描、产物与存档检查
#include "../src/json.hpp"
#include "../src/meta.hpp"
#include <cstdio>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using namespace bg;

static std::string readFile(const std::string& path) {
    std::ifstream in(path.c_str(), std::ios::binary);
    if (!in) return "";
    std::ostringstream ss; ss << in.rdbuf(); return ss.str();
}
static bool fileExists(const std::string& path) {
    std::ifstream in(path.c_str(), std::ios::binary);
    return in.good();
}

int main(int argc, char** argv) {
    std::string root = argc > 1 ? argv[1] : ".";
    int errors = 0;
    auto check = [&](bool ok, const std::string& label) {
        std::printf("  [%s] %s\n", ok ? "OK" : "FAIL", label.c_str());
        if (!ok) ++errors;
    };

    std::printf("=== %s %s 发版自检 ===\n", APP_NAME.c_str(), VERSION.c_str());
    // 1. 版本号与更新日志一致
    Json cl = Json::parse(readFile(root + "/data/changelog.json"));
    check(cl["version"].asString() == VERSION, "changelog.version 与 meta.VERSION 一致");
    check(cl["entries"].size() > 0 && cl["entries"][0]["version"].asString() == VERSION,
          "更新日志首条为当前版本");
    check(cl["entries"][0]["items"].size() > 0, "当前版本有更新内容");
    check(readFile(root + "/build.bat").find("set \"VER=" + VERSION + "\"") != std::string::npos,
          "build.bat 打包版本号与 meta.VERSION 一致");

    // 2. 产物与数据文件
    check(fileExists(root + "/build/TechMeowBoardGame.exe"), "桌面端可执行文件存在");
    check(fileExists(root + "/build/BoardGameServer.exe"), "服务端可执行文件存在");
    check(fileExists(root + "/build/release/TechMeowBoardGame-" + VERSION + ".zip"), "更新包已打包");
    check(fileExists(root + "/src/ui/app.rc") && fileExists(root + "/src/ui/cover.ico") &&
          fileExists(root + "/src/ui/cover.jpg"), "航天封面 EXE 图标与启动页资源存在");
    check(fileExists(root + "/web/public/favicon.ico") &&
          fileExists(root + "/web/public/assets/cover.jpg"), "Web 航天封面与站点图标存在");
    check(fileExists(root + "/build/data/room_data.json"), "运行时存档存在（发布前需导出备份）");
    std::string catalogText = readFile(root + "/data/game_catalog.json");
    check(catalogText.find("dou_dizhu") != std::string::npos &&
          catalogText.find("catan") != std::string::npos &&
          catalogText.find("ticket_to_ride") != std::string::npos &&
          catalogText.find("avalon") != std::string::npos,
          "选游目录包含斗地主/卡坦岛/车票之旅/阿瓦隆");

    // 3. 脱敏扫描：源码不得含真实域名/分享码/邮箱/令牌
    std::vector<std::string> sensitive = {"workbuddy.link", "shareId=", "github.com/",
                                          "@qq.com", "@163.com", "BEGIN PRIVATE KEY"};
    std::vector<std::string> files = {
        "/src/meta.hpp", "/src/main_gui.cpp", "/src/main_server.cpp",
        "/src/room_manager.cpp", "/src/ui/win32_app.cpp",
        "/src/http/http_server.cpp", "/src/http/http_client.cpp",
        "/src/games/selftest_game.cpp", "/src/ai/selftest_ai.cpp",
        "/src/voice/voice_client.cpp", "/src/voice/voice_relay.cpp",
        "/src/path_util.hpp"
    };
    int hits = 0;
    for (const auto& f : files) {
        std::string content = readFile(root + f);
        for (const auto& s : sensitive) {
            if (content.find(s) != std::string::npos) {
                std::printf("      命中敏感词 %s @ %s\n", s.c_str(), f.c_str());
                ++hits;
            }
        }
    }
    check(hits == 0, "源码脱敏扫描通过（0 命中）");

    std::printf("=== %s（%d 项失败）===\n", errors == 0 ? "可以打包发布" : "请修复后再发版", errors);
    return errors == 0 ? 0 : 1;
}
