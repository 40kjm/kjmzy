#pragma once
#include "../game.hpp"

namespace bg {

/**
 * 框架自检示例（不是正式桌游）：2~4 人轮流掷骰 3 轮，验证
 * 房间、座位、回合、隐藏信息过滤、结算与存档全链路。
 */
class SelfTestGame : public Game {
public:
    std::string id() const override { return "selftest"; }
    std::string name() const override { return "框架自检示例"; }
    std::string description() const override {
        return "非正式桌游：2~4 人轮流掷骰，共 3 轮；用于验证回合、隐藏信息与结算链路";
    }
    int minPlayers() const override { return 2; }
    int maxPlayers() const override { return 4; }
    bool isDemo() const override { return true; }
    std::vector<std::string> tags() const override { return {"框架自检"}; }

    Json createInitialState(const Json& players, const Json& options) const override;
    Json getView(const Json& state, const std::string& viewerId) const override;
    Json applyAction(const Json& state, const Json& action, const ActionContext& ctx) const override;
    bool isFinished(const Json& state) const override;
    Json getResult(const Json& state) const override;
    Json uiSpec(const Json& view, const std::string& viewerId) const override;

private:
    static int currentIndex(const Json& state);
};

} // namespace bg
