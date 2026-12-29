#include "http_client.hpp"
#include <cstring>
#include <fstream>
#include <sstream>
#include <winsock2.h>
#include <ws2tcpip.h>
#pragma comment(lib, "ws2_32.lib")

namespace bg {

namespace {
struct RawResponse {
    int status = 0;
    std::string body;
    std::string error;
};

RawResponse rawRequest(const std::string& baseUrl, const std::string& method,
                       const std::string& path, const std::string& body,
                       const std::string& token) {
    RawResponse res;
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        res.error = "网络初始化失败";
        return res;
    }
    std::string rest = baseUrl;
    if (rest.compare(0, 7, "http://") == 0) rest = rest.substr(7);
    size_t slash = rest.find('/');
    std::string hostPort = slash == std::string::npos ? rest : rest.substr(0, slash);
    size_t colon = hostPort.rfind(':');
    std::string host = colon == std::string::npos ? hostPort : hostPort.substr(0, colon);
    std::string port = colon == std::string::npos ? "80" : hostPort.substr(colon + 1);

    addrinfo hints;
    std::memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    addrinfo* result = nullptr;
    if (getaddrinfo(host.c_str(), port.c_str(), &hints, &result) != 0 || !result) {
        res.error = "无法解析服务器地址：" + host;
        WSACleanup();
        return res;
    }
    SOCKET sock = INVALID_SOCKET;
    for (addrinfo* rp = result; rp; rp = rp->ai_next) {
        sock = socket(rp->ai_family, rp->ai_socktype, rp->ai_protocol);
        if (sock == INVALID_SOCKET) continue;
        int timeout = 10000;
        setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));
        setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));
        if (connect(sock, rp->ai_addr, static_cast<int>(rp->ai_addrlen)) == 0) break;
        closesocket(sock);
        sock = INVALID_SOCKET;
    }
    freeaddrinfo(result);
    if (sock == INVALID_SOCKET) {
        res.error = "无法连接服务器：" + host + ":" + port;
        WSACleanup();
        return res;
    }

    std::ostringstream req;
    req << method << " " << path << " HTTP/1.1\r\n"
        << "Host: " << hostPort << "\r\n"
        << "Connection: close\r\n";
    if (!token.empty()) req << "X-Token: " << token << "\r\n";
    if (!body.empty()) {
        req << "Content-Type: application/json; charset=utf-8\r\n"
            << "Content-Length: " << body.size() << "\r\n";
    }
    req << "\r\n" << body;
    std::string out = req.str();
    if (send(sock, out.data(), static_cast<int>(out.size()), 0) == SOCKET_ERROR) {
        res.error = "发送请求失败";
        closesocket(sock);
        WSACleanup();
        return res;
    }
    std::string raw;
    char buf[8192];
    int n;
    while ((n = recv(sock, buf, sizeof(buf), 0)) > 0) raw.append(buf, static_cast<size_t>(n));
    closesocket(sock);
    WSACleanup();

    size_t split = raw.find("\r\n\r\n");
    if (split == std::string::npos) {
        res.error = "服务器响应异常";
        return res;
    }
    std::istringstream firstLine(raw.substr(0, raw.find("\r\n")));
    std::string proto;
    firstLine >> proto >> res.status;
    res.body = raw.substr(split + 4);
    return res;
}
} // namespace

HttpResponse HttpClient::request(const std::string& baseUrl, const std::string& method,
                                 const std::string& path, const std::string& body,
                                 const std::string& token) {
    RawResponse r = rawRequest(baseUrl, method, path, body, token);
    HttpResponse out;
    out.status = r.status;
    out.body = r.body;
    out.error = r.error;
    return out;
}

HttpResponse HttpClient::download(const std::string& baseUrl, const std::string& path,
                                  const std::string& outFile) {
    RawResponse r = rawRequest(baseUrl, "GET", path, "", "");
    HttpResponse out;
    out.status = r.status;
    out.error = r.error;
    if (r.status != 200) {
        if (out.error.empty()) {
            try { out.error = Json::parse(r.body)["error"].asString("下载失败"); }
            catch (...) { out.error = "下载失败"; }
        }
        return out;
    }
    std::ofstream f(outFile.c_str(), std::ios::binary | std::ios::trunc);
    if (!f) {
        out.status = 0;
        out.error = "无法写入更新包：" + outFile;
        return out;
    }
    f.write(r.body.data(), static_cast<std::streamsize>(r.body.size()));
    f.close();
    if (!f) {
        out.status = 0;
        out.error = "更新包写入失败";
    }
    return out;
}

} // namespace bg
