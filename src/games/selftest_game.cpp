#include "selftest_game.hpp"
#include <algorithm>
#include <chrono>
#include <cstdlib>

namespace bg {

Json SelfTestGame::createInitialState(const Json& players, const Json& options) const {
    Json state = Json::object();
    state["round"] = 1;
    state["maxRounds"] = options["rounds"].isNumber()
        ? std::max(1, std::min(6, options["rounds"].asInt())) : 3;
    state["turn"] = 0;
    state["seed"] = static_cast<long long>(
        std::chrono::system_clock::now().time_since_epoch().count() & 0x7FFFFFFF);
    state["history"] = Json::array();
    Json list = Json::array();
    for (const auto& p : players.asArray()) {
        Json ep = Json::object();
        ep["id"] = p["id"];
        ep["name"] = p["name"];
        ep["seat"] = p["seat"];
        ep["score"] = 0;
        ep["lastRoll"] = 0;
        ep["secret"] = 0; // 仅本人可见
        list.push_back(ep);
    }
    state["players"] = list;
    return state;
}

int SelfTestGame::currentIndex(const Json& state) {
    return state["turn"].asInt() % static_cast<int>(state["players"].size());
}

Json SelfTestGame::getView(const Json& state, const std::string& viewerId) const {
    Json view = state;
    Json list = Json::array();
    for (const auto& p : state["players"].asArray()) {
        Json pub = p;
        if (p["id"].asString() != viewerId) {
            pub["secret"] = 0;     // 隐藏他人的秘密值
            pub["lastRoll"] = 0;   // 仅本人在视图中看到自己的点数
        }
        list.push_back(pub);
    }
    view["players"] = list;
    view["yourTurn"] = (!isFinished(state)) &&
        state["players"][static_cast<size_t>(currentIndex(state))]["id"].asString() == viewerId;
    view["currentPlayerId"] = state["players"][static_cast<size_t>(currentIndex(state))]["id"].asString();
    return view;
}

Json SelfTestGame::applyAction(const Json& state, const Json& action, const ActionContext& ctx) const {
    if (action["type"].asString() != "roll") {
        throw std::runtime_error("未知操作，仅支持 roll");
    }
    if (isFinished(state)) throw std::runtime_error("对局已结束");
    size_t idx = static_cast<size_t>(currentIndex(state));
    if (state["players"][idx]["id"].asString() != ctx.playerId) {
        throw std::runtime_error("还没轮到你");
    }
    Json next = state;
    long long seed = state["seed"].asInt();
    seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF;
    int roll = static_cast<int>(seed % 6) + 1;
    next["seed"] = seed;

    std::vector<Json> list = state["players"].asArray();
    list[idx]["score"] = list[idx]["score"].asInt() + roll;
    list[idx]["lastRoll"] = roll;
    list[idx]["secret"] = roll * 10; // 演示字段：只有本人 getView 能看见
    next["players"] = Json::array();
    for (const auto& p : list) next["players"].push_back(p);

    Json hist = state["history"];
    Json entry = Json::object();
    entry["round"] = state["round"];
    entry["player"] = list[idx]["name"].asString();
    entry["roll"] = roll;
    hist.push_back(entry);
    next["history"] = hist;

    int turn = state["turn"].asInt() + 1;
    if (turn >= static_cast<int>(list.size())) {
        turn = 0;
        next["round"] = state["round"].asInt() + 1;
    }
    next["turn"] = turn;
    return next;
}

bool SelfTestGame::isFinished(const Json& state) const {
    return state["round"].asInt() > state["maxRounds"].asInt();
}

Json SelfTestGame::getResult(const Json& state) const {
    int best = -1;
    std::vector<std::string> winners;
    std::string summary = "最终得分：";
    for (const auto& p : state["players"].asArray()) {
        int score = p["score"].asInt();
        summary += p["name"].asString() + " " + std::to_string(score) + " 分；";
        if (score > best) { best = score; winners.clear(); winners.push_back(p["id"].asString()); }
        else if (score == best) winners.push_back(p["id"].asString());
    }
    Json res = Json::object();
    res["winners"] = Json::array();
    for (const auto& w : winners) res["winners"].push_back(w);
    res["summary"] = summary;
    return res;
}

Json SelfTestGame::uiSpec(const Json& view, const std::string& viewerId) const {
    Json spec = Json::object();
    spec["title"] = "框架自检 · 第 " + std::to_string(view["round"].asInt()) +
                    " / " + std::to_string(view["maxRounds"].asInt()) + " 轮";
    Json lines = Json::array();
    if (isFinished(view)) {
        lines.push_back(view["result"]["summary"].asString("对局结束"));
        lines.push_back("这是框架自检示例，具体桌游接入后由对应插件渲染舞台。");
    } else {
        std::string cur;
        for (const auto& p : view["players"].asArray()) {
            if (p["id"].asString() == view["currentPlayerId"].asString()) cur = p["name"].asString();
            std::string line = p["name"].asString() + "  总分 " + std::to_string(p["score"].asInt());
            if (p["id"].asString() == viewerId && p["lastRoll"].asInt() > 0) {
                line += "  上次点数 " + std::to_string(p["lastRoll"].asInt()) +
                        "  隐藏值 " + std::to_string(p["secret"].asInt()) + "（仅你可见）";
            }
            lines.push_back(line);
        }
        lines.push_back("当前行动：" + cur + (view["yourTurn"].asBool() ? "（轮到你）" : ""));
    }
    spec["lines"] = lines;

    Json buttons = Json::array();
    if (view["yourTurn"].asBool()) {
        Json btn = Json::object();
        btn["label"] = "掷骰子 (roll)";
        Json act = Json::object();
        act["type"] = "roll";
        btn["action"] = act;
        btn["enabled"] = true;
        buttons.push_back(btn);
    }
    spec["buttons"] = buttons;
    return spec;
}

BG_REGISTER_GAME(SelfTestGame)

} // namespace bg
