#include "auto_setup.hpp"
#include "../http/http_client.hpp"
#include "../json.hpp"
#include "../meta.hpp"
#include "../path_util.hpp"
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <thread>
#include <winsock2.h>
#include <ws2tcpip.h>

namespace bg {

namespace {

const int DISCOVER_PORT = 31234;
const char* DISCOVER_REQ = "TECHMEOW_DISCOVER_V1";
const char* DISCOVER_RESP = "TECHMEOW_SERVER_V1";

bool quickConnect(const std::string& host, int port, int timeoutMs) {
    if (host.empty() || port <= 0) return false;
    addrinfo hints;
    std::memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    addrinfo* res = nullptr;
    if (getaddrinfo(host.c_str(), std::to_string(port).c_str(), &hints, &res) != 0 || !res) return false;
    bool ok = false;
    for (addrinfo* rp = res; rp; rp = rp->ai_next) {
        SOCKET s = socket(rp->ai_family, rp->ai_socktype, rp->ai_protocol);
        if (s == INVALID_SOCKET) continue;
        u_long nonblock = 1;
        ioctlsocket(s, FIONBIO, &nonblock);
        int rc = connect(s, rp->ai_addr, static_cast<int>(rp->ai_addrlen));
        if (rc == 0) {
            ok = true;
        } else if (WSAGetLastError() == WSAEWOULDBLOCK || WSAGetLastError() == WSAEINPROGRESS) {
            fd_set w;
            FD_ZERO(&w);
            FD_SET(s, &w);
            timeval tv;
            tv.tv_sec = timeoutMs / 1000;
            tv.tv_usec = (timeoutMs % 1000) * 1000;
            if (select(0, nullptr, &w, nullptr, &tv) > 0) {
                int err = 0;
                int len = sizeof(err);
                getsockopt(s, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&err), &len);
                ok = (err == 0);
            }
        }
        closesocket(s);
        if (ok) break;
    }
    freeaddrinfo(res);
    return ok;
}

bool probeHealth(const std::string& url, int& voicePortOut) {
    std::string rest = url;
    if (rest.compare(0, 7, "http://") == 0) rest = rest.substr(7);
    size_t slash = rest.find('/');
    if (slash != std::string::npos) rest = rest.substr(0, slash);
    size_t colon = rest.rfind(':');
    std::string host = colon == std::string::npos ? rest : rest.substr(0, colon);
    int port = colon == std::string::npos ? 80 : std::atoi(rest.substr(colon + 1).c_str());
    if (!quickConnect(host, port, 350)) return false;

    HttpResponse r = HttpClient::request(url, "GET", "/api/health");
    if (!r.ok()) return false;
    try {
        Json j = Json::parse(r.body);
        if (!j["ok"].asBool(true) || j["app"].asString() != APP_NAME) return false;
        voicePortOut = j["voicePort"].asInt(port + 1);
        return true;
    } catch (...) {
        return false;
    }
}

std::string localLanIp() {
    SOCKET s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s == INVALID_SOCKET) return "127.0.0.1";
    sockaddr_in dst;
    std::memset(&dst, 0, sizeof(dst));
    dst.sin_family = AF_INET;
    dst.sin_port = htons(53);
    dst.sin_addr.s_addr = inet_addr("8.8.8.8");
    // 不实际发包，只让系统选出本机出口 IP
    if (connect(s, reinterpret_cast<sockaddr*>(&dst), sizeof(dst)) != 0) {
        closesocket(s);
        return "127.0.0.1";
    }
    sockaddr_in local;
    int len = sizeof(local);
    std::memset(&local, 0, sizeof(local));
    std::string ip = "127.0.0.1";
    if (getsockname(s, reinterpret_cast<sockaddr*>(&local), &len) == 0) {
        ip = inet_ntoa(local.sin_addr);
    }
    closesocket(s);
    return ip;
}

// 局域网广播发现：返回第一个健康的服务端
bool discoverServer(std::string& urlOut, int& voicePortOut) {
    SOCKET s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s == INVALID_SOCKET) return false;
    BOOL bcast = TRUE;
    setsockopt(s, SOL_SOCKET, SO_BROADCAST, reinterpret_cast<const char*>(&bcast), sizeof(bcast));
    int timeout = 250;
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));

    sockaddr_in dst;
    std::memset(&dst, 0, sizeof(dst));
    dst.sin_family = AF_INET;
    dst.sin_port = htons(DISCOVER_PORT);
    dst.sin_addr.s_addr = inet_addr("255.255.255.255");
    std::string req = DISCOVER_REQ;
    sendto(s, req.data(), static_cast<int>(req.size()), 0,
           reinterpret_cast<sockaddr*>(&dst), sizeof(dst));

    char buf[512];
    for (int i = 0; i < 3; ++i) {
        sockaddr_in from;
        int fromLen = sizeof(from);
        int n = recvfrom(s, buf, sizeof(buf) - 1, 0, reinterpret_cast<sockaddr*>(&from), &fromLen);
        if (n <= 0) break;
        buf[n] = '\0';
        std::string resp(buf);
        if (resp.compare(0, std::strlen(DISCOVER_RESP), DISCOVER_RESP) != 0) continue;
        size_t p1 = resp.find('|');
        size_t p2 = p1 == std::string::npos ? std::string::npos : resp.find('|', p1 + 1);
        if (p1 == std::string::npos || p2 == std::string::npos) continue;
        std::string url = resp.substr(p1 + 1, p2 - p1 - 1);
        int vp = std::atoi(resp.substr(p2 + 1).c_str());
        if (probeHealth(url, vp)) {
            urlOut = url;
            voicePortOut = vp;
            closesocket(s);
            return true;
        }
    }
    closesocket(s);
    return false;
}

int pickFreePort(int start, int step) {
    for (int p = start; p < start + 60; p += step) {
        SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (s == INVALID_SOCKET) continue;
        int reuse = 1;
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&reuse), sizeof(reuse));
        sockaddr_in addr;
        std::memset(&addr, 0, sizeof(addr));
        addr.sin_family = AF_INET;
        addr.sin_port = htons(static_cast<u_short>(p));
        addr.sin_addr.s_addr = inet_addr("127.0.0.1");
        bool freePort = (bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == 0);
        closesocket(s);
        if (freePort) return p;
    }
    return 0;
}

bool launchLocalServer(const std::string& exeDir, int port, int voicePort) {
    std::wstring exe = utf8ToWide(exeDir + "\\BoardGameServer.exe");
    std::wstring cmd = L"\"" + exe + L"\" --server --port " + std::to_wstring(port) +
                       L" --voice-port " + std::to_wstring(voicePort);
    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    std::memset(&si, 0, sizeof(si));
    std::memset(&pi, 0, sizeof(pi));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    BOOL ok = CreateProcessW(exe.c_str(), &cmd[0], nullptr, nullptr, FALSE,
                             CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi);
    if (!ok) return false;
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return true;
}

void writeEndpoint(const std::string& dataDir, const AutoSetupResult& r) {
    Json j = Json::object();
    j["url"] = r.serverUrl;
    j["voicePort"] = r.voicePort;
    j["mode"] = r.mode;
    j["detail"] = r.detail;
    j["app"] = APP_NAME;
    writeFileUtf8(dataDir + "\\server_endpoint.json", j.dumpPretty(2));
}

} // namespace

AutoSetupResult autoSetup(const std::string& dataDir, const std::string& exeDir,
                          const std::string& overrideUrl) {
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    AutoSetupResult r;

    // 1. 显式指定（高级覆盖）
    if (!overrideUrl.empty()) {
        int vp = 0;
        if (probeHealth(overrideUrl, vp)) {
            r.serverUrl = overrideUrl;
            r.voicePort = vp;
            r.mode = "manual";
            r.detail = "指定服务端";
            writeEndpoint(dataDir, r);
            return r;
        }
    }

    // 2. 上次自动记住的地址（局域网服务端迁移/重启后快速恢复）
    std::string raw;
    if (readFileUtf8(dataDir + "\\server_endpoint.json", raw)) {
        try {
            Json saved = Json::parse(raw);
            std::string url = saved["url"].asString();
            int vp = saved["voicePort"].asInt(0);
            if (probeHealth(url, vp)) {
                r.serverUrl = url;
                r.voicePort = vp;
                r.mode = saved["mode"].asString("discovered");
                r.detail = "已恢复上次连接";
                writeEndpoint(dataDir, r);
                return r;
            }
        } catch (...) {}
    }

    // 3. 局域网自动发现服务端
    std::string url;
    int vp = 0;
    if (discoverServer(url, vp)) {
        r.serverUrl = url;
        r.voicePort = vp;
        r.mode = "discovered";
        r.detail = "已自动发现联机服务端";
        writeEndpoint(dataDir, r);
        return r;
    }

    // 4. 未发现外部服务端：自动在本机拉起内置服务端（同样支持联机与语音中继）
    int port = pickFreePort(3000, 2);
    if (port > 0) {
        int voicePort = port + 1;
        std::string localUrl = "http://127.0.0.1:" + std::to_string(port);
        if (launchLocalServer(exeDir, port, voicePort)) {
            for (int i = 0; i < 40; ++i) {
                int vp2 = voicePort;
                if (probeHealth(localUrl, vp2)) {
                    r.serverUrl = localUrl;
                    r.voicePort = vp2;
                    r.mode = "local";
                    r.detail = "已自动启用本机联机服务";
                    writeEndpoint(dataDir, r);
                    return r;
                }
                Sleep(100);
            }
        }
    }

    r.detail = "未找到服务端，已降级为单机模式";
    return r;
}

void startDiscoveryResponder(int httpPort, int voicePort) {
    std::thread([] (int hp, int vp) {
        WSADATA wsa;
        if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return;
        SOCKET s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        if (s == INVALID_SOCKET) { WSACleanup(); return; }
        BOOL reuse = TRUE;
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&reuse), sizeof(reuse));
        sockaddr_in addr;
        std::memset(&addr, 0, sizeof(addr));
        addr.sin_family = AF_INET;
        addr.sin_addr.s_addr = htonl(INADDR_ANY);
        addr.sin_port = htons(DISCOVER_PORT);
        if (bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
            closesocket(s);
            WSACleanup();
            return;
        }
        std::string ip = localLanIp();
        std::string response = std::string(DISCOVER_RESP) + "|http://" + ip + ":" +
                               std::to_string(hp) + "|" + std::to_string(vp);
        char buf[256];
        while (true) {
            sockaddr_in from;
            int len = sizeof(from);
            int n = recvfrom(s, buf, sizeof(buf) - 1, 0, reinterpret_cast<sockaddr*>(&from), &len);
            if (n <= 0) continue;
            buf[n] = '\0';
            if (std::string(buf) == DISCOVER_REQ) {
                sendto(s, response.data(), static_cast<int>(response.size()), 0,
                       reinterpret_cast<sockaddr*>(&from), len);
            }
        }
    }, httpPort, voicePort).detach();
}

} // namespace bg
