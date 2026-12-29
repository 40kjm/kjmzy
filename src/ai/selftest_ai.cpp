// 服务端 AI 示例（仅编译进 BoardGameServer.exe，不进入桌面端）
#include "../game.hpp"
#include <stdexcept>

namespace bg {

class SelfTestAi : public GameAi {
public:
    std::string gameId() const override { return "selftest"; }
    std::string name() const override { return "自检规则AI"; }

    Json decide(const Json& view, const std::string& aiPlayerId) const override {
        (void)aiPlayerId;
        if (!view["yourTurn"].asBool()) throw std::runtime_error("AI 当前不在行动回合");
        Json action = Json::object();
        action["type"] = "roll";
        return action;
    }
};

BG_REGISTER_AI(SelfTestAi)

} // namespace bg
