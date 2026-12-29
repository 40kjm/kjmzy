#pragma once
#include "json.hpp"
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace bg {

struct PlayerInfo {
    std::string id;
    std::string name;
    int seat = 0;
};

struct ActionContext {
    std::string playerId;
    std::vector<PlayerInfo> players;
    Json roomMeta;
};

/**
 * 桌游插件抽象基类。
 * 新增桌游：继承 Game，实现全部纯虚函数，在 cpp 末尾用 BG_REGISTER_GAME(类名) 自动注册。
 * 所有状态都是 Json，天然支持存档、网络传输与隐藏信息过滤。
 */
class Game {
public:
    virtual ~Game() {}

    virtual std::string id() const = 0;
    virtual std::string name() const = 0;
    virtual std::string description() const = 0;
    virtual int minPlayers() const = 0;
    virtual int maxPlayers() const = 0;
    virtual bool isDemo() const { return false; }
    virtual std::vector<std::string> tags() const { return {}; }

    // 开局：players 为 [{id,name,seat}]，options 为建房配置
    virtual Json createInitialState(const Json& players, const Json& options) const = 0;

    // 视图脱敏：只允许返回 viewerId 能看的信息（隐藏手牌/暗牌/秘密目标必须在此剔除）
    // 对局进行中须附带 yourTurn(bool) 与 currentPlayerId(string)，供服务端 AI 判断行动时机
    virtual Json getView(const Json& state, const std::string& viewerId) const = 0;

    // 执行动作：非法操作 throw std::runtime_error("原因")；返回新状态
    virtual Json applyAction(const Json& state, const Json& action, const ActionContext& ctx) const = 0;

    virtual bool isFinished(const Json& state) const = 0;

    // 结算，可选；返回 {winners:[playerId], summary:"..."}
    virtual Json getResult(const Json& state) const {
        (void)state;
        return Json::object();
    }

    // 原生界面描述，供 Win32 通用舞台渲染；具体桌游可覆写以画出自己的按钮/棋盘/手牌
    // 格式：{ title: "...", lines: ["..."], buttons: [{label:"...", action:{type:"..."}, enabled:true}] }
    virtual Json uiSpec(const Json& view, const std::string& viewerId) const {
        (void)viewerId;
        Json spec = Json::object();
        spec["title"] = name();
        spec["lines"] = Json::array();
        spec["lines"].push_back("状态数据：" + view.dump());
        spec["buttons"] = Json::array();
        return spec;
    }
};

class GameRegistry {
public:
    using Factory = std::shared_ptr<Game> (*)();
    static GameRegistry& instance() {
        static GameRegistry reg;
        return reg;
    }

    void registerGame(Factory f) {
        auto probe = f();
        std::string id = probe->id();
        if (factories_.count(id)) return;
        factories_[id] = f;
    }

    std::shared_ptr<Game> create(const std::string& id) const {
        auto it = factories_.find(id);
        return it == factories_.end() ? nullptr : it->second();
    }

    std::vector<std::string> ids() const {
        std::vector<std::string> out;
        for (const auto& kv : factories_) out.push_back(kv.first);
        return out;
    }

    Json catalog() const {
        Json list = Json::array();
        for (const auto& kv : factories_) {
            auto g = kv.second();
            Json item = Json::object();
            item["id"] = g->id();
            item["name"] = g->name();
            item["description"] = g->description();
            item["minPlayers"] = g->minPlayers();
            item["maxPlayers"] = g->maxPlayers();
            item["demo"] = g->isDemo();
            Json tags = Json::array();
            for (const auto& t : g->tags()) tags.push_back(t);
            item["tags"] = tags;
            list.push_back(item);
        }
        return list;
    }

private:
    std::map<std::string, Factory> factories_;
};

// ============================================================
// 服务端 AI 接口：AI 代码只编译进 BoardGameServer.exe，不进桌面端
// 服务端在 AI 轮到行动时自动 decide() -> applyAction()，客户端只接收结果视图
// ============================================================
class GameAi {
public:
    virtual ~GameAi() {}
    virtual std::string gameId() const = 0;
    virtual std::string name() const = 0;
    // 入参是该 AI 玩家自己的脱敏视图；返回 action Json，如 {"type":"play","card":3}
    virtual Json decide(const Json& view, const std::string& aiPlayerId) const = 0;
};

class AiRegistry {
public:
    using Factory = std::shared_ptr<GameAi> (*)();
    static AiRegistry& instance() {
        static AiRegistry reg;
        return reg;
    }
    void registerAi(Factory f) {
        auto probe = f();
        factories_[probe->gameId()] = f;
    }
    std::shared_ptr<GameAi> create(const std::string& gameId) const {
        auto it = factories_.find(gameId);
        return it == factories_.end() ? nullptr : it->second();
    }
    Json catalog() const {
        Json list = Json::array();
        for (const auto& kv : factories_) {
            auto ai = kv.second();
            Json item = Json::object();
            item["gameId"] = ai->gameId();
            item["name"] = ai->name();
            list.push_back(item);
        }
        return list;
    }
private:
    std::map<std::string, Factory> factories_;
};

} // namespace bg

// 在桌游实现 cpp 末尾写一行 BG_REGISTER_GAME(MyGame) 即可完成注册
#define BG_REGISTER_GAME(ClassName)                                                       \
    namespace {                                                                           \
    struct ClassName##BgAutoRegister {                                                    \
        ClassName##BgAutoRegister() {                                                     \
            bg::GameRegistry::instance().registerGame(                                    \
                []() -> std::shared_ptr<bg::Game> { return std::make_shared<ClassName>(); }); \
        }                                                                                 \
    };                                                                                    \
    static ClassName##BgAutoRegister ClassName##BgAutoRegInstance;                        \
    }

// 服务端 AI 注册宏（只链接进 BoardGameServer.exe）
#define BG_REGISTER_AI(ClassName)                                                         \
    namespace {                                                                           \
    struct ClassName##BgAiAutoRegister {                                                  \
        ClassName##BgAiAutoRegister() {                                                   \
            bg::AiRegistry::instance().registerAi(                                       \
                []() -> std::shared_ptr<bg::GameAi> { return std::make_shared<ClassName>(); }); \
        }                                                                                 \
    };                                                                                    \
    static ClassName##BgAiAutoRegister ClassName##BgAiAutoRegInstance;                    \
    }
