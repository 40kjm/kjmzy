#pragma once
// ============================================================
// 新桌游开发模板
// ============================================================
// 1. 复制本文件为 src/games/<your_game>.hpp，把类名改成 YourGame
// 2. 实现所有纯虚函数；建议在 .cpp 末尾写 BG_REGISTER_GAME(YourGame)
// 3. 在 src/main.cpp 顶部 #include "games/your_game.hpp"
// 4. 重新运行 build.bat，游戏自动出现在大厅，房间/存档/网络/界面全部复用框架
//
// 设计要点：
//   - 所有游戏状态都是 bg::Json，便于存档、网络传输和回放
//   - getView() 是唯一的脱敏出口：手牌、暗牌、秘密目标绝不能出现在其他玩家的视图里
//   - applyAction() 校验合法性，非法操作 throw std::runtime_error("中文原因")
//   - uiSpec() 返回通用原生控件描述，Win32 界面会自动渲染标题/文本行/按钮
// ============================================================
#include "../game.hpp"

namespace bg {

class GameTemplate : public Game {
public:
    std::string id() const override { return "my-game"; }
    std::string name() const override { return "我的桌游"; }
    std::string description() const override { return "一句话说明玩法"; }
    int minPlayers() const override { return 2; }
    int maxPlayers() const override { return 4; }
    std::vector<std::string> tags() const override { return {"策略"}; }

    Json createInitialState(const Json& players, const Json& options) const override {
        (void)options;
        Json state = Json::object();
        state["turn"] = 0;
        state["players"] = players;
        return state;
    }

    Json getView(const Json& state, const std::string& viewerId) const override {
        (void)viewerId;
        return state; // 示例无隐藏信息；有隐藏信息时必须在此过滤
    }

    Json applyAction(const Json& state, const Json& action, const ActionContext& ctx) const override {
        if (action["type"].asString() != "example") {
            throw std::runtime_error("未知操作");
        }
        (void)ctx;
        return state;
    }

    bool isFinished(const Json& state) const override {
        (void)state;
        return false;
    }

    Json getResult(const Json& state) const override {
        Json res = Json::object();
        res["winners"] = Json::array();
        res["summary"] = "";
        (void)state;
        return res;
    }
};

} // namespace bg
