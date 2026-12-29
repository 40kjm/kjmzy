#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include "games/selftest_game.hpp"
#include "meta.hpp"
#include "net/auto_setup.hpp"
#include "path_util.hpp"
#include <string>

int runLauncher(const std::string& dataDir, const std::string& serverUrl, std::string& selectedGame);
int runDesktop(const std::string& dataDir, const std::string& serverUrl, const std::string& selectedGame);

static std::string exeDir() {
    wchar_t path[MAX_PATH] = {0};
    GetModuleFileNameW(nullptr, path, MAX_PATH);
    std::wstring ws(path);
    size_t pos = ws.find_last_of(L"\\/");
    std::wstring dir = pos == std::wstring::npos ? ws : ws.substr(0, pos);
    return bg::wideToUtf8(dir);
}

int WINAPI WinMain(HINSTANCE, HINSTANCE, LPSTR, int) {
    std::string dir = exeDir();
    std::string dataDir = dir + "\\data";
    CreateDirectoryW(bg::utf8ToWide(dataDir).c_str(), nullptr);

    std::string serverUrl;
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            if (std::wstring(argv[i]) == L"--connect" && i + 1 < argc) {
                serverUrl = bg::wideToUtf8(argv[i + 1]);
                ++i;
            }
        }
        LocalFree(argv);
    }
    bg::GameRegistry::instance();
    // 自动完成联机与语音中继配置：优先发现局域网服务端，否则自动在本机拉起内置服务端
    std::string overrideUrl = serverUrl;
    bg::AutoSetupResult setup = bg::autoSetup(dataDir, dir, overrideUrl);
    serverUrl = setup.serverUrl;
    std::string selectedGame;
    if (runLauncher(dataDir, serverUrl, selectedGame) != 0) return 0;
    return runDesktop(dataDir, serverUrl, selectedGame);
}
