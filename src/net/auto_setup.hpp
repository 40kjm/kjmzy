#pragma once
#include <string>

namespace bg {

/** 程序自动完成联机与语音配置，无需用户手动填写地址或开关 */
struct AutoSetupResult {
    std::string serverUrl;
    int voicePort = 0;
    std::string mode;   // discovered / local / manual
    std::string detail; // 可读的状态说明
};

AutoSetupResult autoSetup(const std::string& dataDir,
                          const std::string& exeDir,
                          const std::string& overrideUrl = "");

/** 服务端调用：响应局域网自动发现广播 */
void startDiscoveryResponder(int httpPort, int voicePort);

} // namespace bg
