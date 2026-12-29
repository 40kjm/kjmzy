#include "http_server.hpp"
#include "../meta.hpp"
#include "../path_util.hpp"
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <sstream>
#include <sys/stat.h>
#include <thread>
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#pragma comment(lib, "ws2_32.lib")

namespace bg {

namespace {
std::string toLower(std::string s) {
    for (auto& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

std::map<std::string, std::string> parseQuery(const std::string& q) {
    std::map<std::string, std::string> out;
    size_t i = 0;
    while (i < q.size()) {
        size_t amp = q.find('&', i);
        if (amp == std::string::npos) amp = q.size();
        std::string kv = q.substr(i, amp - i);
        size_t eq = kv.find('=');
        if (eq != std::string::npos) out[kv.substr(0, eq)] = kv.substr(eq + 1);
        i = amp + 1;
    }
    return out;
}

std::string exeDirectory() {
    wchar_t path[MAX_PATH] = {0};
    GetModuleFileNameW(nullptr, path, MAX_PATH);
    std::wstring ws(path);
    size_t pos = ws.find_last_of(L"\\/");
    std::wstring dir = pos == std::wstring::npos ? ws : ws.substr(0, pos);
    return wideToUtf8(dir);
}

long long fileSizeUtf8(const std::string& path) {
    WIN32_FILE_ATTRIBUTE_DATA info;
    if (!GetFileAttributesExW(utf8ToWide(path).c_str(), GetFileExInfoStandard, &info)) return 0;
    return (static_cast<long long>(info.nFileSizeHigh) << 32) | info.nFileSizeLow;
}

std::string packagePath(std::string& fileName) {
    std::string dir = exeDirectory();
    std::string zip = dir + "\\release\\TechMeowBoardGame-" + VERSION + ".zip";
    if (fileSizeUtf8(zip) > 0) {
        fileName = "TechMeowBoardGame-" + VERSION + ".zip";
        return zip;
    }
    fileName = "TechMeowBoardGame.exe";
    return dir + "\\TechMeowBoardGame.exe";
}

void serveDownload(SOCKET client, const std::string& filePath, const std::string& fileName) {
    std::string body;
    if (!readFileUtf8(filePath, body)) {
        std::string err = "{\"error\":\"安装包尚未生成，请先运行 build.bat\"}";
        std::ostringstream resp;
        resp << "HTTP/1.1 404 Not Found\r\nContent-Type: application/json; charset=utf-8\r\n"
             << "Content-Length: " << err.size() << "\r\nConnection: close\r\n\r\n" << err;
        std::string s = resp.str();
        send(client, s.data(), static_cast<int>(s.size()), 0);
        closesocket(client);
        return;
    }
    std::ostringstream resp;
    resp << "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n"
         << "Content-Disposition: attachment; filename=\"" << fileName << "\"\r\n"
         << "Content-Length: " << body.size() << "\r\nConnection: close\r\n\r\n";
    std::string head = resp.str();
    send(client, head.data(), static_cast<int>(head.size()), 0);
    for (size_t sent = 0; sent < body.size();) {
        int n = send(client, body.data() + sent, static_cast<int>(std::min<size_t>(body.size() - sent, 65536)), 0);
        if (n <= 0) break;
        sent += static_cast<size_t>(n);
    }
    closesocket(client);
}

std::string headerValue(const std::string& headers, const std::string& name) {
    std::string key = toLower(name) + ":";
    std::istringstream iss(headers);
    std::string line;
    while (std::getline(iss, line)) {
        std::string low = toLower(line);
        size_t p = low.find(key);
        if (p == 0) {
            size_t start = line.find(':') + 1;
            while (start < line.size() && (line[start] == ' ' || line[start] == '\t')) ++start;
            std::string v = line.substr(start);
            while (!v.empty() && (v.back() == '\r' || v.back() == '\n' || v.back() == ' ')) v.pop_back();
            return v;
        }
    }
    return "";
}
} // namespace

HttpServer::HttpServer(RoomManager& rm, int port, int voicePort)
    : rm_(rm), port_(port), voicePort_(voicePort > 0 ? voicePort : port + 1) {}

void HttpServer::run() {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        std::fprintf(stderr, "[server] WSAStartup 失败\n");
        return;
    }
    SOCKET listenSock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listenSock == INVALID_SOCKET) {
        std::fprintf(stderr, "[server] socket 失败\n");
        WSACleanup();
        return;
    }
    int yes = 1;
    setsockopt(listenSock, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&yes), sizeof(yes));
    sockaddr_in addr;
    std::memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = INADDR_ANY;
    addr.sin_port = htons(static_cast<u_short>(port_));
    if (bind(listenSock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
        std::fprintf(stderr, "[server] 绑定端口 %d 失败（可能被占用）\n", port_);
        closesocket(listenSock);
        WSACleanup();
        return;
    }
    if (listen(listenSock, 16) == SOCKET_ERROR) {
        closesocket(listenSock);
        WSACleanup();
        return;
    }
    std::printf("[server] %s %s 已启动：http://0.0.0.0:%d\n", APP_NAME.c_str(), VERSION.c_str(), port_);
    std::fflush(stdout);
    while (true) {
        SOCKET client = accept(listenSock, nullptr, nullptr);
        if (client == INVALID_SOCKET) break;
        int timeout = 5000;
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));
        std::thread(&HttpServer::handleClient, this, reinterpret_cast<void*>(client)).detach();
    }
    closesocket(listenSock);
    WSACleanup();
}

void HttpServer::handleClient(void* socketArg) {
    SOCKET client = reinterpret_cast<SOCKET>(socketArg);
    std::string raw;
    char buf[4096];
    size_t headerEnd = std::string::npos;
    while (raw.size() < 256 * 1024) {
        int n = recv(client, buf, sizeof(buf), 0);
        if (n <= 0) break;
        raw.append(buf, static_cast<size_t>(n));
        headerEnd = raw.find("\r\n\r\n");
        if (headerEnd != std::string::npos) {
            std::string headers = raw.substr(0, headerEnd);
            std::string cl = headerValue(headers, "Content-Length");
            size_t need = headerEnd + 4 + (cl.empty() ? 0 : static_cast<size_t>(std::atoi(cl.c_str())));
            if (raw.size() >= need) { raw.resize(need); break; }
        }
    }
    int status = 200;
    std::string body;
    bool handled = false;
    do {
        if (headerEnd == std::string::npos) { status = 400; body = "{\"error\":\"请求头不完整\"}"; break; }
        std::string headers = raw.substr(0, headerEnd);
        std::string content = raw.substr(headerEnd + 4);
        std::istringstream firstLine(headers);
        std::string method, target, proto;
        firstLine >> method >> target >> proto;
        method = toLower(method);
        std::string pathOnly = target.substr(0, target.find('?'));
        if (method == "get" && pathOnly == "/api/update/download") {
            std::string fileName;
            serveDownload(client, packagePath(fileName), fileName);
            handled = true;
            break;
        }
        std::string path = target, query;
        size_t qpos = target.find('?');
        if (qpos != std::string::npos) {
            path = target.substr(0, qpos);
            query = target.substr(qpos + 1);
        }
        std::string token = headerValue(headers, "X-Token");
        if (token.empty()) {
            auto q = parseQuery(query);
            token = q.count("token") ? q["token"] : "";
        }
        try {
            Json res = dispatch(method, path, query, content, token);
            body = res.dump();
        } catch (const ApiError& e) {
            status = e.status;
            Json j = Json::object();
            j["error"] = e.what();
            body = j.dump();
        } catch (const std::exception& e) {
            status = 500;
            Json j = Json::object();
            j["error"] = e.what();
            body = j.dump();
        }
    } while (false);

    if (handled) return;
    std::ostringstream resp;
    resp << "HTTP/1.1 " << status << " " << (status == 200 ? "OK" : "Error") << "\r\n"
         << "Content-Type: application/json; charset=utf-8\r\n"
         << "Content-Length: " << body.size() << "\r\n"
         << "Access-Control-Allow-Origin: *\r\n"
         << "Connection: close\r\n\r\n" << body;
    std::string out = resp.str();
    send(client, out.data(), static_cast<int>(out.size()), 0);
    closesocket(client);
}

Json HttpServer::dispatch(const std::string& method, const std::string& path,
                          const std::string& query, const std::string& body,
                          const std::string& token) {
    auto q = parseQuery(query);
    Json req = body.empty() ? Json::object() : Json::parse(body);
    if (method == "get" && path == "/api/health") {
        Json j = Json::object();
        j["ok"] = true;
        j["app"] = APP_NAME;
        j["version"] = VERSION;
        j["games"] = GameRegistry::instance().catalog().size();
        j["voicePort"] = voicePort_;
        return j;
    }
    if (method == "get" && path == "/api/version") {
        Json j = Json::object();
        j["app"] = APP_NAME;
        j["version"] = VERSION;
        j["versionTag"] = VERSION_TAG;
        j["date"] = VERSION_DATE;
        return j;
    }
    if (method == "get" && path == "/api/changelog") return rm_.getChangelog();
    if (method == "get" && path == "/api/games") {
        Json games = GameRegistry::instance().catalog();
        Json ais = AiRegistry::instance().catalog();
        for (auto& g : games.asArray()) {
            bool hasAi = false;
            for (const auto& ai : ais.asArray()) {
                if (ai["gameId"].asString() == g["id"].asString()) hasAi = true;
            }
            g["hasAi"] = hasAi;
        }
        return games;
    }
    if (method == "get" && path == "/api/ai") return AiRegistry::instance().catalog();
    if (method == "get" && path == "/api/catalog") return rm_.getCatalog();
    if (method == "get" && path == "/api/lobby/chat") return rm_.getLobbyChat();
    if (method == "post" && path == "/api/lobby/chat") {
        ApiResult r = rm_.lobbyChat(token, req["text"].asString());
        if (r.status != 200) throw ApiError(r.status, r.body["error"].asString());
        return r.body;
    }
    if (method == "get" && path == "/api/update/check") {
        std::string fileName;
        std::string file = packagePath(fileName);
        long long size = fileSizeUtf8(file);
        std::string ver = q.count("ver") ? q["ver"] : "";
        Json res = Json::object();
        res["latest"] = VERSION;
        res["versionTag"] = VERSION_TAG;
        res["needUpdate"] = (!ver.empty() && ver != VERSION);
        res["downloadUrl"] = "/api/update/download";
        res["fileName"] = fileName;
        res["size"] = size;
        return res;
    }
    if (method == "post" && path == "/api/identify") return rm_.identify(req);
    if (method == "get" && path == "/api/rooms") return rm_.listRooms();

    std::vector<std::string> parts;
    std::istringstream iss(path);
    std::string seg;
    while (std::getline(iss, seg, '/')) if (!seg.empty()) parts.push_back(seg);

    if (parts.size() >= 2 && parts[0] == "api" && parts[1] == "rooms") {
        std::string roomId = parts.size() >= 3 ? parts[2] : "";
        std::string sub = parts.size() >= 4 ? parts[3] : "";
        if (method == "post" && roomId.empty()) {
            ApiResult r = rm_.createRoom(token, req);
            if (r.status != 200) throw ApiError(r.status, r.body["error"].asString());
            return r.body;
        }
        if (method == "get" && !roomId.empty() && sub.empty()) return rm_.getView(roomId, token);
        if (method == "post" && !roomId.empty()) {
            ApiResult r;
            if (sub == "join") r = rm_.joinRoom(roomId, token);
            else if (sub == "leave") r = rm_.leaveRoom(roomId, token);
            else if (sub == "start") r = rm_.startGame(roomId, token, req["options"]);
            else if (sub == "action") r = rm_.act(roomId, token, req);
            else if (sub == "chat") r = rm_.chat(roomId, token, req["text"].asString());
            else if (sub == "bots") r = rm_.addBot(roomId, token, req["aiId"].asString());
            else throw ApiError(404, "未知接口");
            if (r.status != 200) throw ApiError(r.status, r.body["error"].asString());
            return r.body;
        }
    }
    throw ApiError(404, "未知接口：" + path);
}

} // namespace bg
