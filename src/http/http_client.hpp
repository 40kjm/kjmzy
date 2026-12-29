#pragma once
#include "../json.hpp"
#include <string>

namespace bg {

struct HttpResponse {
    int status = 0;
    std::string body;
    std::string error;
    bool ok() const { return status >= 200 && status < 300; }
};

/** 极简 WinSock2 HTTP 客户端，用于桌面端连接局域网/云端 C++ 后端 */
class HttpClient {
public:
    static HttpResponse request(const std::string& baseUrl, const std::string& method,
                                const std::string& path, const std::string& body = "",
                                const std::string& token = "");
    // 下载更新包到本地文件，返回状态码与错误信息
    static HttpResponse download(const std::string& baseUrl, const std::string& path,
                                 const std::string& outFile);
};

} // namespace bg
