#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <objbase.h>
typedef ULONG PROPID; // MinGW 头文件补声明
#include <gdiplus.h>
#include "../http/http_client.hpp"
#include "../meta.hpp"
#include "../path_util.hpp"
#include "../room_manager.hpp"
#include "../voice/voice_client.hpp"
#include <algorithm>
#include <cmath>
#include <ctime>
#include <cstdio>
#include <cstring>
#include <map>
#include <set>
#include <sstream>
#include <vector>

using namespace bg;

int runLauncher(const std::string& dataDir, const std::string& serverUrl, std::string& selectedGame);

namespace {

// ---------- 控件 ID ----------
const int ID_NAME_EDIT = 1001;
const int ID_SAVE_NAME = 1002;
const int ID_GAME_LIST = 1010;
const int ID_CREATE_ROOM = 1011;
const int ID_ROOM_LIST = 1012;
const int ID_JOIN_ROOM = 1013;
const int ID_REFRESH = 1014;
const int ID_STAGE_TITLE = 1020;
const int ID_STAGE_TEXT = 1021;
const int ID_ACTION_AREA = 1022;
const int ID_PLAYER_LIST = 1030;
const int ID_START_GAME = 1031;
const int ID_LEAVE_ROOM = 1032;
const int ID_ADD_BOT = 1033;
const int ID_LOG_LIST = 1040;
const int ID_CHAT_EDIT = 1041;
const int ID_CHAT_SEND = 1042;
const int ID_CHAT_LIST = 1043;
const int ID_STATUS = 1050;
const int ID_LBL_GAMES = 1060;
const int ID_LBL_ROOMS = 1061;
const int ID_LBL_SEATS = 1062;
const int ID_LBL_LOG = 1063;
const int ID_LBL_CHAT = 1064;
const int ID_VOICE_TOGGLE = 1070;
const int ID_VOICE_MUTE = 1071;
const int ID_ACTION_BASE = 3000;

const int IDM_REFRESH = 2001;
const int IDM_GUIDE = 2002;
const int IDM_CHANGELOG = 2003;
const int IDM_ABOUT = 2004;
const int IDM_EXIT = 2005;
const int IDM_SWITCH_GAME = 2006;
const int IDM_OPEN_CHAT = 2007;
const int WM_APP_SWITCH_GAME = WM_APP + 1;

// 聊天窗口
const int IDC_CONV_LIST = 4101;
const int IDC_MSG_LIST = 4102;
const int IDC_INPUT = 4103;
const int IDC_SEND = 4104;
const int IDC_VOICE = 4105;
const int IDC_MUTE = 4106;
const int IDC_BACK = 4107;

// 启动选游窗口
const int IDL_LIST = 4001;
const int IDL_ENTER = 4002;
const int IDL_QUIT = 4003;
const int IDL_STATUS = 4004;

struct ChatMsg {
    std::wstring name;
    std::wstring text;
    std::wstring time;
    bool self = false;
};

struct GameCard {
    std::string id;
    std::string name;
    std::string desc;
    std::string tags;
    std::string status; // ready / demo / planned
    int minP = 2, maxP = 4;
};

// ---------- 公共绘制 ----------
std::wstring toWide(const std::string& s) { return utf8ToWide(s); }
std::string toUtf8(const std::wstring& w) { return wideToUtf8(w); }

std::wstring formatTime(long long ms) {
    if (ms <= 0) return L"";
    time_t t = static_cast<time_t>(ms / 1000);
    struct tm local;
    struct tm* lp = std::localtime(&t);
    if (!lp) return L"";
    local = *lp;
    wchar_t buf[32];
    std::swprintf(buf, 32, L"%02d:%02d", local.tm_hour, local.tm_min);
    return buf;
}

int bubbleLines(const std::wstring& text, int maxPx, HFONT font, HDC dc) {
    HFONT old = static_cast<HFONT>(SelectObject(dc, font));
    int lines = 1, cur = 0;
    for (size_t i = 0; i < text.size(); ++i) {
        wchar_t c = text[i];
        if (c == L'\n') { ++lines; cur = 0; continue; }
        SIZE sz;
        GetTextExtentPoint32W(dc, &c, 1, &sz);
        cur += sz.cx;
        if (cur > maxPx) { ++lines; cur = sz.cx; }
    }
    SelectObject(dc, old);
    return std::max(1, lines);
}

int measureBubble(const ChatMsg& m, int listWidth, HFONT font, HDC dc) {
    int bubbleW = std::max(140, listWidth - 96);
    int lines = bubbleLines(m.text, bubbleW - 22, font, dc);
    return 24 + lines * 20 + 16;
}

void paintBubble(DRAWITEMSTRUCT* dis, const ChatMsg& m, HFONT font, HFONT smallFont) {
    HDC dc = dis->hDC;
    RECT rc = dis->rcItem;
    int W = rc.right - rc.left;
    int H = rc.bottom - rc.top;
    SetBkMode(dc, TRANSPARENT);
    int bubbleW = std::max(140, W - 96);
    int lines = bubbleLines(m.text, bubbleW - 22, font, dc);
    int bubbleH = 24 + lines * 20 + 8;
    int ax = m.self ? (W - 44) : 10;
    int bx = m.self ? (W - 44 - bubbleW) : 50;
    int by = rc.top + 22;

    // 头像
    HBRUSH av = CreateSolidBrush(m.self ? RGB(63, 156, 97) : RGB(91, 141, 220));
    HBRUSH oldBr = static_cast<HBRUSH>(SelectObject(dc, av));
    Ellipse(dc, ax, by, ax + 32, by + 32);
    SelectObject(dc, oldBr);
    DeleteObject(av);
    SetTextColor(dc, RGB(255, 255, 255));
    HFONT oldF = static_cast<HFONT>(SelectObject(dc, smallFont));
    std::wstring initial = m.name.empty() ? L"?" : m.name.substr(0, 1);
    RECT ar = { ax, by, ax + 32, by + 32 };
    DrawTextW(dc, initial.c_str(), -1, &ar, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    SelectObject(dc, oldF);

    // 昵称与时间
    SetTextColor(dc, RGB(120, 128, 140));
    RECT hr = { bx, rc.top + 2, bx + bubbleW, rc.top + 20 };
    std::wstring head = m.name + (m.time.empty() ? L"" : (L"  " + m.time));
    SelectObject(dc, smallFont);
    DrawTextW(dc, head.c_str(), -1, &hr, DT_RIGHT | DT_SINGLELINE | DT_VCENTER);

    // 气泡
    COLORREF fill = m.self ? RGB(149, 236, 105) : RGB(255, 255, 255);
    COLORREF edge = m.self ? RGB(126, 211, 87) : RGB(220, 224, 230);
    HBRUSH bubble = CreateSolidBrush(fill);
    HPEN pen = CreatePen(PS_SOLID, 1, edge);
    HBRUSH ob = static_cast<HBRUSH>(SelectObject(dc, bubble));
    HPEN op = static_cast<HPEN>(SelectObject(dc, pen));
    RoundRect(dc, bx, by, bx + bubbleW, by + bubbleH, 12, 12);
    SelectObject(dc, ob);
    SelectObject(dc, op);
    DeleteObject(bubble);
    DeleteObject(pen);

    SetTextColor(dc, RGB(30, 32, 36));
    RECT tr = { bx + 11, by + 8, bx + bubbleW - 11, by + bubbleH - 6 };
    SelectObject(dc, font);
    DrawTextW(dc, m.text.c_str(), -1, &tr, DT_WORDBREAK | DT_LEFT | DT_TOP);
}

void RefreshChatWindow(HWND hwnd);

// ---------- 应用状态 ----------
struct App {
    std::string dataDir;
    std::string serverUrl;
    std::string token;
    std::string playerId;
    std::string selectedGame;
    std::string currentRoom;
    RoomManager local;
    Json currentView;
    Json gamesCatalog;
    std::vector<int> actionIds;
    std::map<int, Json> actionMap;
    std::vector<ChatMsg> chatMessages;
    std::set<std::string> joinedRooms;
    VoiceClient voice;
    bool voiceOn = false;
    std::string voiceRoom;
    int voicePortOverride = 0;
    std::string setupDetail;
    HWND hwnd = nullptr;
    HWND chatWnd = nullptr;
    HFONT font = nullptr;
    HFONT smallFont = nullptr;

    App(const std::string& dir, const std::string& url, const std::string& game)
        : dataDir(dir), serverUrl(url), selectedGame(game), local(dir) {
        std::string raw;
        if (readFileUtf8(dataDir + "\\server_endpoint.json", raw)) {
            try {
                Json ep = Json::parse(raw);
                voicePortOverride = ep["voicePort"].asInt(0);
                setupDetail = ep["detail"].asString();
            } catch (...) {}
        }
    }

    std::string configPath() const { return dataDir + "\\client_config.json"; }
    int voicePort() const {
        if (voicePortOverride > 0) return voicePortOverride;
        size_t pos = serverUrl.rfind(':');
        int p = pos == std::string::npos ? 80 : std::atoi(serverUrl.substr(pos + 1).c_str());
        return p + 1;
    }
    std::string voiceHost() const {
        std::string rest = serverUrl;
        if (rest.compare(0, 7, "http://") == 0) rest = rest.substr(7);
        size_t pos = rest.rfind(':');
        return pos == std::string::npos ? rest : rest.substr(0, pos);
    }

    void loadConfig() {
        std::string raw;
        if (!readFileUtf8(configPath(), raw)) return;
        try {
            Json cfg = Json::parse(raw);
            token = cfg["token"].asString();
            if (cfg.has("lastNickname")) {
                SetWindowTextW(GetDlgItem(hwnd, ID_NAME_EDIT), toWide(cfg["lastNickname"].asString()).c_str());
            }
        } catch (...) {}
    }

    void saveConfig(const std::string& nickname) {
        Json cfg = Json::object();
        cfg["token"] = token;
        cfg["serverUrl"] = serverUrl;
        cfg["lastNickname"] = nickname;
        writeFileUtf8(configPath(), cfg.dumpPretty(2));
    }

    Json call(const std::string& method, const std::string& path, const Json& body = Json()) {
        if (!serverUrl.empty()) {
            HttpResponse r = HttpClient::request(serverUrl, method, path,
                                                 body.isNull() ? "" : body.dump(), token);
            if (!r.error.empty()) throw std::runtime_error(r.error);
            Json parsed = Json::parse(r.body);
            if (!r.ok()) throw std::runtime_error(parsed["error"].asString("服务器错误"));
            return parsed;
        }
        std::vector<std::string> parts;
        std::istringstream iss(path);
        std::string seg;
        while (std::getline(iss, seg, '/')) if (!seg.empty()) parts.push_back(seg);

        if (method == "POST" && path == "/api/identify") return local.identify(body);
        if (method == "GET" && path == "/api/games") return GameRegistry::instance().catalog();
        if (method == "GET" && path == "/api/catalog") return local.getCatalog();
        if (method == "GET" && path == "/api/changelog") return local.getChangelog();
        if (method == "GET" && path == "/api/rooms") return local.listRooms();
        if (method == "GET" && path == "/api/lobby/chat") return local.getLobbyChat();
        if (method == "POST" && path == "/api/lobby/chat") {
            ApiResult r = local.lobbyChat(token, body["text"].asString());
            if (r.status != 200) throw std::runtime_error(r.body["error"].asString());
            return r.body;
        }

        ApiResult res(200, Json());
        if (method == "POST" && parts.size() == 2 && parts[0] == "api" && parts[1] == "rooms") {
            res = local.createRoom(token, body);
        } else if (parts.size() >= 3 && parts[0] == "api" && parts[1] == "rooms") {
            std::string id = parts[2];
            std::string sub = parts.size() >= 4 ? parts[3] : "";
            if (method == "GET" && sub.empty()) return local.getView(id, token);
            if (method == "POST") {
                if (sub == "join") res = local.joinRoom(id, token);
                else if (sub == "leave") res = local.leaveRoom(id, token);
                else if (sub == "start") res = local.startGame(id, token, body["options"]);
                else if (sub == "action") res = local.act(id, token, body);
                else if (sub == "chat") res = local.chat(id, token, body["text"].asString());
                else if (sub == "bots") res = local.addBot(id, token, body["aiId"].asString());
                else throw std::runtime_error("未知接口");
            }
        } else throw std::runtime_error("未知接口：" + path);

        if (res.status != 200) throw std::runtime_error(res.body["error"].asString("操作失败"));
        local.save();
        return res.body;
    }

    void status(const std::string& msg) {
        if (hwnd) SetWindowTextW(GetDlgItem(hwnd, ID_STATUS), toWide(msg).c_str());
    }
    void statusErr(const std::exception& e) { status(std::string("错误：") + e.what()); }

    void ensureIdentity() {
        wchar_t buf[64] = {0};
        GetWindowTextW(GetDlgItem(hwnd, ID_NAME_EDIT), buf, 64);
        std::string name = toUtf8(buf);
        Json req = Json::object();
        req["token"] = token;
        req["name"] = name;
        Json res = call("POST", "/api/identify", req);
        token = res["token"].asString();
        playerId = res["player"]["id"].asString();
        saveConfig(name);
    }

    void refreshAll() {
        try {
            ensureIdentity();
            refreshGames();
            refreshRooms();
            if (!currentRoom.empty()) refreshCurrentView();
            status(std::string("自动联机 · ") + (setupDetail.empty() ? "已就绪" : setupDetail) +
                   " · " + (serverUrl.empty() ? "单机" : serverUrl) +
                   " · 语音自动开启 · " + VERSION);
        } catch (const std::exception& e) { statusErr(e); }
    }

    void refreshGames() {
        HWND list = GetDlgItem(hwnd, ID_GAME_LIST);
        SendMessageW(list, LB_RESETCONTENT, 0, 0);
        gamesCatalog = call("GET", "/api/games");
        int sel = 0;
        for (size_t i = 0; i < gamesCatalog.size(); ++i) {
            const auto& g = gamesCatalog[i];
            std::string label = g["name"].asString() + " (" +
                std::to_string(g["minPlayers"].asInt()) + "-" +
                std::to_string(g["maxPlayers"].asInt()) + "人)";
            if (g["demo"].asBool()) label += " [自检]";
            SendMessageW(list, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(toWide(label).c_str()));
            if (g["id"].asString() == selectedGame) sel = static_cast<int>(i);
        }
        if (gamesCatalog.size() > 0) SendMessageW(list, LB_SETCURSEL, sel, 0);
    }

    int selectedGameIndex() const {
        return static_cast<int>(SendMessageW(GetDlgItem(hwnd, ID_GAME_LIST), LB_GETCURSEL, 0, 0));
    }

    void refreshRooms() {
        HWND list = GetDlgItem(hwnd, ID_ROOM_LIST);
        SendMessageW(list, LB_RESETCONTENT, 0, 0);
        Json rooms = call("GET", "/api/rooms");
        for (const auto& r : rooms.asArray()) {
            std::string label = r["name"].asString() + " · " + r["gameName"].asString() +
                " [" + std::to_string(r["playerCount"].asInt()) + "/" +
                std::to_string(r["maxPlayers"].asInt()) + "] " +
                (r["status"].asString() == "waiting" ? "等待中" :
                 (r["status"].asString() == "playing" ? "进行中" : "已结束"));
            SendMessageW(list, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(toWide(label).c_str()));
        }
    }

    void refreshCurrentView() {
        Json view = call("GET", "/api/rooms/" + currentRoom);
        currentView = view;
        joinedRooms.insert(currentRoom);
        renderView();
        if (chatWnd) RefreshChatWindow(chatWnd);
    }

    void buildChatMessages(const Json& msgs) {
        chatMessages.clear();
        for (const auto& m : msgs.asArray()) {
            ChatMsg cm;
            cm.name = toWide(m["name"].asString());
            cm.text = toWide(m["text"].asString());
            cm.time = formatTime(m["ts"].asInt());
            cm.self = m["playerId"].asString() == playerId;
            chatMessages.push_back(cm);
        }
    }

    void renderView() {
        Json v = currentView;
        SetWindowTextW(GetDlgItem(hwnd, ID_STAGE_TITLE),
            toWide(v["name"].asString() + " · " + v["gameName"].asString() +
                   " · 房间号 " + v["id"].asString()).c_str());

        HWND players = GetDlgItem(hwnd, ID_PLAYER_LIST);
        SendMessageW(players, LB_RESETCONTENT, 0, 0);
        for (const auto& p : v["players"].asArray()) {
            std::string line = std::to_string(p["seat"].asInt()) + "号位  " +
                               p["name"].asString() +
                               (p["id"].asString() == v["hostId"].asString() ? " [房主]" : "") +
                               (p["id"].asString() == playerId ? " (你)" : "") +
                               (p["isBot"].asBool() ? " [AI]" : "");
            SendMessageW(players, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(toWide(line).c_str()));
        }

        std::wstring text;
        Json spec = v["uiSpec"];
        if (spec.isObject()) {
            if (spec.has("title")) text += L"【" + toWide(spec["title"].asString()) + L"】\r\n";
            for (const auto& line : spec["lines"].asArray()) text += toWide(line.asString()) + L"\r\n";
        } else if (!v["gameView"].isNull()) {
            text = toWide(v["gameView"].dumpPretty(2));
        }
        if (v["status"].asString() == "waiting") {
            int minP = 2;
            for (const auto& g : gamesCatalog.asArray()) {
                if (g["id"].asString() == v["gameId"].asString()) minP = g["minPlayers"].asInt();
            }
            text = L"房间等待中：至少需要 " + toWide(std::to_string(minP)) +
                   L" 名玩家，房主点击「开始对局」开局，也可添加服务端 AI。\r\n" + text;
        }
        SetWindowTextW(GetDlgItem(hwnd, ID_STAGE_TEXT), text.c_str());

        HWND log = GetDlgItem(hwnd, ID_LOG_LIST);
        SendMessageW(log, LB_RESETCONTENT, 0, 0);
        for (const auto& e : v["log"].asArray()) {
            SendMessageW(log, LB_ADDSTRING, 0,
                         reinterpret_cast<LPARAM>(toWide(e["text"].asString()).c_str()));
        }
        SendMessageW(log, LB_SETCURSEL, static_cast<WPARAM>(SendMessageW(log, LB_GETCOUNT, 0, 0) - 1), 0);

        HWND chat = GetDlgItem(hwnd, ID_CHAT_LIST);
        SendMessageW(chat, LB_RESETCONTENT, 0, 0);
        buildChatMessages(v["chat"]);
        for (const auto& cm : chatMessages) {
            SendMessageW(chat, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(cm.text.c_str()));
        }
        SendMessageW(chat, LB_SETCURSEL, static_cast<WPARAM>(chatMessages.size() ? chatMessages.size() - 1 : 0), 0);
        InvalidateRect(chat, nullptr, TRUE);

        for (int id : actionIds) {
            HWND b = GetDlgItem(hwnd, id);
            if (b) DestroyWindow(b);
        }
        actionIds.clear();
        actionMap.clear();
        HWND area = GetDlgItem(hwnd, ID_ACTION_AREA);
        RECT rc;
        GetClientRect(area, &rc);
        int x = 8, y = 8;
        if (spec.isObject() && spec["buttons"].isArray()) {
            int nextId = ID_ACTION_BASE;
            for (const auto& btn : spec["buttons"].asArray()) {
                if (!btn["enabled"].asBool(true)) continue;
                HWND b = CreateWindowW(L"BUTTON", toWide(btn["label"].asString()).c_str(),
                    WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
                    x, y, 150, 32, area, reinterpret_cast<HMENU>(nextId),
                    GetModuleHandle(nullptr), nullptr);
                SendMessageW(b, WM_SETFONT, reinterpret_cast<WPARAM>(font), TRUE);
                actionIds.push_back(nextId);
                actionMap[nextId] = btn["action"];
                x += 160;
                if (x + 150 > rc.right) { x = 8; y += 40; }
            }
        }
        EnableWindow(GetDlgItem(hwnd, ID_START_GAME),
                     v["status"].asString() == "waiting" && v["hostId"].asString() == playerId ? TRUE : FALSE);
        EnableWindow(GetDlgItem(hwnd, ID_LEAVE_ROOM),
                     v["status"].asString() != "playing" && v["isMember"].asBool() ? TRUE : FALSE);
        EnableWindow(GetDlgItem(hwnd, ID_ADD_BOT),
                     !serverUrl.empty() && v["status"].asString() == "waiting" &&
                     v["hostId"].asString() == playerId ? TRUE : FALSE);
        refreshRooms();
        autoVoice();
    }

    void checkUpdate() {
        if (serverUrl.empty()) return;
        try {
            Json up = call("GET", "/api/update/check?ver=" + VERSION);
            if (!up["needUpdate"].asBool()) return;
            std::wstring msg = L"服务器版本 " + toWide(up["latest"].asString()) +
                               L"，当前版本 " + toWide(VERSION) + L"。\r\n是否下载新版安装包？";
            if (MessageBoxW(hwnd, msg.c_str(), L"发现新版本", MB_YESNO | MB_ICONQUESTION) != IDYES) return;
            std::string dir = dataDir + "\\updates";
            CreateDirectoryW(toWide(dir).c_str(), nullptr);
            std::string file = dir + "\\" + up["fileName"].asString("update.zip");
            HttpResponse r = HttpClient::download(serverUrl, up["downloadUrl"].asString(), file);
            if (!r.ok()) throw std::runtime_error(r.error.empty() ? "下载失败" : r.error);
            std::wstring sel = L"/select,\"" + toWide(file) + L"\"";
            ShellExecuteW(hwnd, L"open", L"explorer.exe", sel.c_str(), nullptr, SW_SHOW);
            status("更新包已下载：" + file);
        } catch (const std::exception& e) { status(std::string("更新检查：") + e.what()); }
    }

    // 程序自动连接语音中继：加入房间即自动开麦，离开房间自动断开，用户无需设置
    void autoVoice() {
        if (serverUrl.empty() || currentRoom.empty()) {
            if (voiceOn) { voice.stop(); voiceOn = false; voiceRoom.clear(); }
            return;
        }
        if (voiceOn && voiceRoom == currentRoom) return;
        if (voiceOn) { voice.stop(); voiceOn = false; voiceRoom.clear(); }
        std::string err;
        if (!voice.start(voiceHost(), voicePort(), currentRoom, token, err)) {
            status("语音自动连接失败：" + err);
            return;
        }
        voiceOn = true;
        voiceRoom = currentRoom;
        if (hwnd) SetWindowTextW(GetDlgItem(hwnd, ID_VOICE_MUTE),
                                 voice.muted() ? L"取消静音" : L"静音");
        status("实时语音已自动开启 · 房间 " + currentRoom + "（可随时点静音）");
    }
};

App* g_app = nullptr;

// ---------- 启动选游页 ----------
std::vector<GameCard> g_cards;
int g_cardSel = 0;
int g_launcherExit = 0;
HFONT g_launchFont = nullptr;
HFONT g_launchSmall = nullptr;
HFONT g_launchCard = nullptr;
HFONT g_launchBtn = nullptr;
ULONG_PTR g_gdiToken = 0;
IStream* g_coverStream = nullptr;
Gdiplus::Image* g_coverImg = nullptr;
int g_launchTick = 0;
int g_launchHover = -1;
const int LAUNCH_W = 860;
const int LAUNCH_H = 600;
const int LAUNCH_HERO_H = 140;

bool loadCoverResource() {
    HMODULE h = GetModuleHandle(nullptr);
    HRSRC hr = FindResourceW(h, MAKEINTRESOURCEW(101), MAKEINTRESOURCEW(10)); // RT_RCDATA = 10
    if (!hr) return false;
    HGLOBAL loaded = LoadResource(h, hr);
    if (!loaded) return false;
    DWORD sz = SizeofResource(h, hr);
    void* src = LockResource(loaded);
    if (!src || !sz) return false;
    HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, sz);
    if (!mem) return false;
    void* dst = GlobalLock(mem);
    if (!dst) { GlobalFree(mem); return false; }
    std::memcpy(dst, src, sz);
    GlobalUnlock(mem);
    IStream* st = nullptr;
    if (FAILED(CreateStreamOnHGlobal(mem, TRUE, &st))) { GlobalFree(mem); return false; }
    g_coverStream = st;
    g_coverImg = Gdiplus::Image::FromStream(st);
    return g_coverImg && g_coverImg->GetLastStatus() == Gdiplus::Ok;
}

void drawLauncherBackground(HWND hwnd, HDC dc) {
    using namespace Gdiplus;
    Graphics g(dc);
    g.SetSmoothingMode(SmoothingModeAntiAlias);
    // 深空渐变底色
    Rect full(0, 0, LAUNCH_W, LAUNCH_H);
    LinearGradientBrush bg(full, Color(0xff, 7, 11, 24), Color(0xff, 15, 26, 52), LinearGradientModeVertical);
    g.FillRectangle(&bg, full);

    // 航天封面（嵌入 EXE 资源），按比例裁切铺满顶部主视觉
    if (g_coverImg) {
        int iw = static_cast<int>(g_coverImg->GetWidth());
        int ih = static_cast<int>(g_coverImg->GetHeight());
        if (iw > 0 && ih > 0) {
            double scale = std::max(static_cast<double>(LAUNCH_W) / iw,
                                    static_cast<double>(LAUNCH_HERO_H) / ih);
            int sw = static_cast<int>(std::round(LAUNCH_W / scale));
            int sh = static_cast<int>(std::round(LAUNCH_HERO_H / scale));
            int sx = (iw - sw) / 2;
            int sy = (ih - sh) / 2;
            g.DrawImage(g_coverImg, Rect(0, 0, LAUNCH_W, LAUNCH_HERO_H),
                        sx, sy, sw, sh, UnitPixel);
        }
    }
    // 深空玻璃遮罩，保证文字可读 + 氛围光斑
    LinearGradientBrush veil(Rect(0, 0, LAUNCH_W, LAUNCH_HERO_H),
        Color(0xe8, 8, 13, 30), Color(0x55, 9, 16, 36), LinearGradientModeHorizontal);
    g.FillRectangle(&veil, Rect(0, 0, LAUNCH_W, LAUNCH_HERO_H));
    LinearGradientBrush foot(Rect(0, LAUNCH_HERO_H - 36, LAUNCH_W, 36),
        Color(0x00, 9, 14, 28), Color(0xff, 9, 14, 28), LinearGradientModeVertical);
    g.FillRectangle(&foot, Rect(0, LAUNCH_HERO_H - 36, LAUNCH_W, 36));

    // 动态星点与脉冲光斑
    for (int i = 0; i < 72; ++i) {
        int x = (i * 197 + 53) % LAUNCH_W;
        int y = ((i * 113 + 29) + g_launchTick / 3) % LAUNCH_H;
        int pulse = (g_launchTick / 6 + i * 7) % 60;
        int alpha = 70 + static_cast<int>(110 * (1.0 - std::abs(pulse - 30) / 30.0));
        int r = 1 + (i % 3 == 0 ? 1 : 0);
        SolidBrush star(Color(alpha, 200, 224, 255));
        g.FillEllipse(&star, static_cast<REAL>(x), static_cast<REAL>(y), static_cast<REAL>(r), static_cast<REAL>(r));
    }
    int glowR = 130 + (g_launchTick % 40);
    SolidBrush glow(Color(18, 66, 158, 255));
    g.FillEllipse(&glow, 670.0f, 40.0f - glowR / 3.0f, static_cast<REAL>(glowR), static_cast<REAL>(glowR));
}

std::vector<GameCard> loadCards(const std::string& dataDir, const std::string& serverUrl) {
    std::vector<GameCard> cards;
    std::string raw;
    if (readFileUtf8(dataDir + "\\game_catalog.json", raw)) {
        try {
            Json cat = Json::parse(raw);
            for (const auto& g : cat["games"].asArray()) {
                GameCard c;
                c.id = g["id"].asString();
                c.name = g["name"].asString();
                c.desc = g["description"].asString();
                c.minP = g["minPlayers"].asInt();
                c.maxP = g["maxPlayers"].asInt();
                c.status = g["status"].asString("planned");
                Json tags = g["tags"];
                for (const auto& t : tags.asArray()) c.tags += toUtf8(L"#" + toWide(t.asString())) + "  ";
                cards.push_back(c);
            }
        } catch (...) {}
    }
    std::string gamesRaw;
    if (!serverUrl.empty()) {
        HttpResponse r = HttpClient::request(serverUrl, "GET", "/api/games", "", "");
        if (r.ok()) gamesRaw = r.body;
    } else {
        gamesRaw = GameRegistry::instance().catalog().dump();
    }
    if (!gamesRaw.empty()) {
        try {
            Json ready = Json::parse(gamesRaw);
            for (auto& c : cards) {
                for (const auto& g : ready.asArray()) {
                    if (g["id"].asString() == c.id) {
                        c.status = g["demo"].asBool() ? "demo" : "ready";
                        break;
                    }
                }
            }
            bool found = false;
            for (const auto& g : ready.asArray()) if (g["id"].asString() == "selftest") found = true;
            if (!found && cards.empty()) {
                GameCard c;
                c.id = "selftest"; c.name = "框架自检示例"; c.status = "demo";
                c.desc = "轮流掷骰 3 轮，验证房间、回合、AI 与隐藏信息";
                c.minP = 2; c.maxP = 4;
                cards.push_back(c);
            }
        } catch (...) {}
    }
    return cards;
}

static HFONT makeFont(int height, int weight) {
    return CreateFontW(height, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET,
                       OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, DEFAULT_QUALITY,
                       DEFAULT_PITCH | FF_SWISS, L"Microsoft YaHei UI");
}

LRESULT CALLBACK LauncherProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
    case WM_CREATE: {
        loadCoverResource();
        g_launchFont = makeFont(-24, 700);
        g_launchCard = makeFont(-16, 700);
        g_launchBtn = makeFont(-14, 600);
        g_launchSmall = makeFont(-13, 400);
        HWND title = CreateWindowW(L"STATIC", toWide(APP_NAME + "  " + VERSION).c_str(),
            WS_CHILD | WS_VISIBLE | SS_LEFT, 24, 18, 600, 36, hwnd, nullptr, GetModuleHandle(nullptr), nullptr);
        SendMessageW(title, WM_SETFONT, reinterpret_cast<WPARAM>(g_launchFont), TRUE);
        HWND sub = CreateWindowW(L"STATIC",
            L"航天主题 · 选择桌游 · 自动联机与实时语音已就绪",
            WS_CHILD | WS_VISIBLE | SS_LEFT, 26, 62, 720, 24, hwnd, nullptr, GetModuleHandle(nullptr), nullptr);
        SendMessageW(sub, WM_SETFONT, reinterpret_cast<WPARAM>(g_launchSmall), TRUE);
        HWND tip = CreateWindowW(L"STATIC",
            L"斗地主 / 卡坦岛 / 车票之旅 / 阿瓦隆  ·  服务端规则与 AI",
            WS_CHILD | WS_VISIBLE | SS_LEFT, 26, 92, 720, 22, hwnd, nullptr, GetModuleHandle(nullptr), nullptr);
        SendMessageW(tip, WM_SETFONT, reinterpret_cast<WPARAM>(g_launchSmall), TRUE);
        HWND list = CreateWindowW(L"LISTBOX", L"", WS_CHILD | WS_VISIBLE | WS_VSCROLL |
            LBS_OWNERDRAWVARIABLE | LBS_HASSTRINGS | LBS_NOTIFY,
            24, 154, 812, 348, hwnd, reinterpret_cast<HMENU>(IDL_LIST), GetModuleHandle(nullptr), nullptr);
        SendMessageW(list, WM_SETFONT, reinterpret_cast<WPARAM>(g_launchCard), TRUE);
        for (const auto& c : g_cards) {
            SendMessageW(list, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(toWide(c.name).c_str()));
        }
        if (!g_cards.empty()) SendMessageW(list, LB_SETCURSEL, 0, 0);
        HWND status = CreateWindowW(L"STATIC",
            L"提示：选择桌游后点「进入桌游」；联机与实时语音已由程序自动配置",
            WS_CHILD | WS_VISIBLE | SS_LEFT, 26, 508, 810, 24, hwnd,
            reinterpret_cast<HMENU>(IDL_STATUS), GetModuleHandle(nullptr), nullptr);
        SendMessageW(status, WM_SETFONT, reinterpret_cast<WPARAM>(g_launchSmall), TRUE);
        HWND enter = CreateWindowW(L"BUTTON", L"进入桌游", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
            24, 548, 160, 38, hwnd, reinterpret_cast<HMENU>(IDL_ENTER), GetModuleHandle(nullptr), nullptr);
        SendMessageW(enter, WM_SETFONT, reinterpret_cast<WPARAM>(g_launchBtn), TRUE);
        HWND quit = CreateWindowW(L"BUTTON", L"退出", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
            676, 548, 160, 38, hwnd, reinterpret_cast<HMENU>(IDL_QUIT), GetModuleHandle(nullptr), nullptr);
        SendMessageW(quit, WM_SETFONT, reinterpret_cast<WPARAM>(g_launchBtn), TRUE);
        SetTimer(hwnd, 1, 70, nullptr);
        return 0;
    }
    case WM_PAINT: {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(hwnd, &ps);
        drawLauncherBackground(hwnd, dc);
        EndPaint(hwnd, &ps);
        return 0;
    }
    case WM_TIMER:
        ++g_launchTick;
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
    case WM_CTLCOLORSTATIC: {
        HDC dc = reinterpret_cast<HDC>(wParam);
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, RGB(236, 244, 255));
        return reinterpret_cast<LRESULT>(GetStockObject(NULL_BRUSH));
    }
    case WM_MOUSEMOVE: {
        POINT pt = { LOWORD(lParam), HIWORD(lParam) };
        HWND list = GetDlgItem(hwnd, IDL_LIST);
        RECT lrc; GetWindowRect(list, &lrc);
        MapWindowPoints(nullptr, hwnd, reinterpret_cast<POINT*>(&lrc), 2);
        int hover = -1;
        if (pt.x >= lrc.left && pt.x <= lrc.right && pt.y >= lrc.top && pt.y <= lrc.bottom) {
            LRESULT it = SendMessageW(list, LB_ITEMFROMPOINT, 0,
                MAKELPARAM(pt.x - lrc.left, pt.y - lrc.top));
            if (HIWORD(it) == 0 && LOWORD(it) < static_cast<int>(g_cards.size()))
                hover = static_cast<int>(LOWORD(it));
        }
        if (hover != g_launchHover) {
            int old = g_launchHover;
            g_launchHover = hover;
            HDC dc = GetDC(list);
            if (old >= 0) {
                RECT orc = { 0, old * 92, 812, (old + 1) * 92 };
                InvalidateRect(list, &orc, FALSE);
            }
            if (hover >= 0) {
                RECT hrc = { 0, hover * 92, 812, (hover + 1) * 92 };
                InvalidateRect(list, &hrc, FALSE);
            }
            ReleaseDC(list, dc);
        }
        return 0;
    }
    case WM_MEASUREITEM: {
        MEASUREITEMSTRUCT* mis = reinterpret_cast<MEASUREITEMSTRUCT*>(lParam);
        if (mis->CtlID == IDL_LIST) mis->itemHeight = 92;
        return 0;
    }
    case WM_DRAWITEM: {
        DRAWITEMSTRUCT* dis = reinterpret_cast<DRAWITEMSTRUCT*>(lParam);
        if (dis->CtlID == IDL_ENTER || dis->CtlID == IDL_QUIT) {
            HDC dc = dis->hDC;
            RECT rc = dis->rcItem;
            bool primary = dis->CtlID == IDL_ENTER;
            bool pressed = (dis->itemState & ODS_SELECTED) != 0;
            COLORREF fill = primary ? (pressed ? RGB(48, 122, 222) : RGB(38, 102, 205))
                                    : (pressed ? RGB(48, 62, 92) : RGB(30, 42, 68));
            COLORREF edge = primary ? RGB(104, 178, 255) : RGB(84, 104, 140);
            HBRUSH br = CreateSolidBrush(fill);
            HPEN pen = CreatePen(PS_SOLID, 1, edge);
            HBRUSH ob = static_cast<HBRUSH>(SelectObject(dc, br));
            HPEN op = static_cast<HPEN>(SelectObject(dc, pen));
            RoundRect(dc, rc.left, rc.top, rc.right, rc.bottom, 18, 18);
            SelectObject(dc, ob); SelectObject(dc, op);
            DeleteObject(br); DeleteObject(pen);
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, RGB(242, 248, 255));
            SelectObject(dc, g_launchBtn);
            DrawTextW(dc, dis->CtlID == IDL_ENTER ? L"进入桌游  ›" : L"退出", -1, &rc,
                      DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            return TRUE;
        }
        if (dis->CtlID != IDL_LIST) return 0;
        size_t idx = dis->itemID;
        if (idx >= g_cards.size()) return 0;
        const GameCard& c = g_cards[idx];
        HDC dc = dis->hDC;
        RECT rc = dis->rcItem;
        bool sel = (dis->itemState & ODS_SELECTED) != 0;
        bool hover = static_cast<int>(idx) == g_launchHover;
        SetBkMode(dc, TRANSPARENT);
        COLORREF bg = sel ? RGB(28, 48, 86) : (hover ? RGB(22, 36, 66) : RGB(16, 25, 46));
        COLORREF edge = sel ? RGB(96, 176, 255) : (hover ? RGB(64, 104, 168) : RGB(40, 56, 88));
        HBRUSH br = CreateSolidBrush(bg);
        HPEN pen = CreatePen(PS_SOLID, sel || hover ? 2 : 1, edge);
        HBRUSH ob = static_cast<HBRUSH>(SelectObject(dc, br));
        HPEN op = static_cast<HPEN>(SelectObject(dc, pen));
        RoundRect(dc, rc.left + 2, rc.top + 3, rc.right - 4, rc.bottom - 3, 16, 16);
        SelectObject(dc, ob); SelectObject(dc, op);
        DeleteObject(br); DeleteObject(pen);
        bool ready = c.status == "ready";
        bool demo = c.status == "demo";
        COLORREF accent = ready ? RGB(76, 217, 138) : (demo ? RGB(94, 196, 255) : RGB(120, 134, 158));
        HBRUSH ab = CreateSolidBrush(accent);
        ob = static_cast<HBRUSH>(SelectObject(dc, ab));
        RoundRect(dc, rc.left + 4, rc.top + 14, rc.left + 10, rc.bottom - 14, 3, 3);
        SelectObject(dc, ob); DeleteObject(ab);

        SetTextColor(dc, RGB(240, 246, 255));
        RECT tr = { rc.left + 24, rc.top + 8, rc.right - 150, rc.top + 38 };
        SelectObject(dc, g_launchCard);
        DrawTextW(dc, toWide(c.name).c_str(), -1, &tr, DT_SINGLELINE | DT_VCENTER);

        std::wstring badge = ready ? L"● 可进入" : (demo ? L"● 框架自检" : L"○ 待接入");
        SetTextColor(dc, accent);
        RECT br2 = { rc.right - 140, rc.top + 10, rc.right - 18, rc.top + 36 };
        SelectObject(dc, g_launchSmall);
        DrawTextW(dc, badge.c_str(), -1, &br2, DT_RIGHT | DT_SINGLELINE | DT_VCENTER);

        std::wstring info = toWide(std::to_string(c.minP) + "-" + std::to_string(c.maxP) + "人   ") +
                            toWide(c.tags);
        SetTextColor(dc, RGB(146, 174, 214));
        RECT ir = { rc.left + 24, rc.top + 40, rc.right - 20, rc.top + 60 };
        DrawTextW(dc, info.c_str(), -1, &ir, DT_SINGLELINE | DT_VCENTER);

        SetTextColor(dc, RGB(186, 202, 226));
        RECT dr = { rc.left + 24, rc.top + 60, rc.right - 20, rc.bottom - 6 };
        DrawTextW(dc, toWide(c.desc).c_str(), -1, &dr, DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
        return TRUE;
    }
    case WM_COMMAND: {
        int id = LOWORD(wParam);
        int notify = HIWORD(wParam);
        if (id == IDL_LIST && (notify == LBN_DBLCLK || notify == LBN_SELCHANGE)) {
            if (notify == LBN_DBLCLK) id = IDL_ENTER;
            else return 0;
        }
        if (id == IDL_ENTER) {
            int sel = static_cast<int>(SendMessageW(GetDlgItem(hwnd, IDL_LIST), LB_GETCURSEL, 0, 0));
            if (sel < 0 || sel >= static_cast<int>(g_cards.size())) return 0;
            const GameCard& c = g_cards[sel];
            if (c.status != "ready" && c.status != "demo") {
                SetWindowTextW(GetDlgItem(hwnd, IDL_STATUS),
                    (L"「" + toWide(c.name) + L"」规则待接入；加入 Game 子类与服务端 AI 后自动开放").c_str());
                return 0;
            }
            g_cardSel = sel;
            g_launcherExit = 0;
            DestroyWindow(hwnd);
            return 0;
        }
        if (id == IDL_QUIT) { g_launcherExit = 2; DestroyWindow(hwnd); return 0; }
        return 0;
    }
    case WM_DESTROY:
        KillTimer(hwnd, 1);
        if (g_launchFont) DeleteObject(g_launchFont);
        if (g_launchSmall) DeleteObject(g_launchSmall);
        if (g_launchCard) DeleteObject(g_launchCard);
        if (g_launchBtn) DeleteObject(g_launchBtn);
        g_launchFont = g_launchSmall = g_launchCard = g_launchBtn = nullptr;
        delete g_coverImg; g_coverImg = nullptr;
        if (g_coverStream) { g_coverStream->Release(); g_coverStream = nullptr; }
        Gdiplus::GdiplusShutdown(g_gdiToken);
        PostQuitMessage(g_launcherExit);
        return 0;
    default:
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

int runLauncherImpl(const std::string& dataDir, const std::string& serverUrl, std::string& selectedGame) {
    g_cards = loadCards(dataDir, serverUrl);
    g_cardSel = -1;
    g_launcherExit = 0;
    g_launchHover = -1;
    g_launchTick = 0;
    Gdiplus::GdiplusStartupInput si;
    if (Gdiplus::GdiplusStartup(&g_gdiToken, &si, nullptr) != Gdiplus::Ok) g_gdiToken = 0;
    WNDCLASSEXW wc;
    std::memset(&wc, 0, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = LauncherProc;
    wc.hInstance = GetModuleHandle(nullptr);
    wc.lpszClassName = L"TechMeowLauncherWindow";
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(wc.hInstance, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hbrBackground = reinterpret_cast<HBRUSH>(CreateSolidBrush(RGB(9, 14, 28)));
    RegisterClassExW(&wc);
    HWND hwnd = CreateWindowW(wc.lpszClassName,
        toWide(APP_NAME + " " + VERSION + " · 桌游选择").c_str(),
        WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
        120, 80, LAUNCH_W, LAUNCH_H, nullptr, nullptr, wc.hInstance, nullptr);
    if (!hwnd) { Gdiplus::GdiplusShutdown(g_gdiToken); return 1; }
    ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);
    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    if (g_launcherExit == 0 && g_cardSel >= 0 && g_cardSel < static_cast<int>(g_cards.size())) {
        selectedGame = g_cards[g_cardSel].id;
        return 0;
    }
    return 1;
}

// ---------- 独立聊天窗口 ----------
std::wstring g_chatConv = L"大厅公共频道";
std::string g_lastChatDump;
long long g_lastChatTs = 0;

void RefreshChatWindow(HWND hwnd) {
    App& a = *g_app;
    HWND conv = GetDlgItem(hwnd, IDC_CONV_LIST);
    if (SendMessageW(conv, LB_GETCOUNT, 0, 0) == 0) {
        SendMessageW(conv, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(L"大厅公共频道"));
        for (const auto& r : a.joinedRooms) {
            SendMessageW(conv, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(toWide(r).c_str()));
        }
        int sel = 0;
        for (int i = 0; i < static_cast<int>(a.joinedRooms.size()); ++i) {
            if (toWide(a.currentRoom) == toWide(std::vector<std::string>(a.joinedRooms.begin(), a.joinedRooms.end())[i])) sel = i + 1;
        }
        SendMessageW(conv, LB_SETCURSEL, sel, 0);
        g_chatConv = L"大厅公共频道";
    }
    wchar_t cur[128] = {0};
    int sel = static_cast<int>(SendMessageW(conv, LB_GETCURSEL, 0, 0));
    if (sel >= 0) SendMessageW(conv, LB_GETTEXT, sel, reinterpret_cast<LPARAM>(cur));
    g_chatConv = cur;
    try {
        Json msgs;
        if (g_chatConv == L"大厅公共频道") msgs = a.call("GET", "/api/lobby/chat");
        else msgs = a.call("GET", "/api/rooms/" + toUtf8(g_chatConv))["chat"];
        std::string dump = msgs.dump();
        if (dump == g_lastChatDump) return;
        g_lastChatDump = dump;
        HWND list = GetDlgItem(hwnd, IDC_MSG_LIST);
        SendMessageW(list, LB_RESETCONTENT, 0, 0);
        a.buildChatMessages(msgs);
        for (const auto& m : a.chatMessages) {
            SendMessageW(list, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(m.text.c_str()));
        }
        SendMessageW(list, LB_SETCURSEL, static_cast<WPARAM>(a.chatMessages.size() ? a.chatMessages.size() - 1 : 0), 0);
        InvalidateRect(list, nullptr, TRUE);
    } catch (...) {}
}

LRESULT CALLBACK ChatProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    App& a = *g_app;
    switch (msg) {
    case WM_CREATE: {
        HWND conv = CreateWindowW(L"LISTBOX", L"", WS_CHILD | WS_VISIBLE | WS_BORDER | WS_VSCROLL | LBS_NOTIFY,
            10, 46, 180, 430, hwnd, reinterpret_cast<HMENU>(IDC_CONV_LIST), GetModuleHandle(nullptr), nullptr);
        SendMessageW(conv, WM_SETFONT, reinterpret_cast<WPARAM>(a.font), TRUE);
        HWND title = CreateWindowW(L"STATIC", L"聊天", WS_CHILD | WS_VISIBLE, 200, 10, 200, 26,
            hwnd, nullptr, GetModuleHandle(nullptr), nullptr);
        SendMessageW(title, WM_SETFONT, reinterpret_cast<WPARAM>(a.font), TRUE);
        HWND msgs = CreateWindowW(L"LISTBOX", L"", WS_CHILD | WS_VISIBLE | WS_BORDER | WS_VSCROLL |
            LBS_OWNERDRAWVARIABLE | LBS_HASSTRINGS | LBS_NOTIFY,
            200, 46, 500, 350, hwnd, reinterpret_cast<HMENU>(IDC_MSG_LIST), GetModuleHandle(nullptr), nullptr);
        SendMessageW(msgs, WM_SETFONT, reinterpret_cast<WPARAM>(a.font), TRUE);
        HWND input = CreateWindowW(L"EDIT", L"", WS_CHILD | WS_VISIBLE | WS_BORDER | ES_AUTOHSCROLL,
            200, 404, 370, 30, hwnd, reinterpret_cast<HMENU>(IDC_INPUT), GetModuleHandle(nullptr), nullptr);
        SendMessageW(input, WM_SETFONT, reinterpret_cast<WPARAM>(a.font), TRUE);
        CreateWindowW(L"BUTTON", L"发送", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
            576, 404, 60, 30, hwnd, reinterpret_cast<HMENU>(IDC_SEND), GetModuleHandle(nullptr), nullptr);
        CreateWindowW(L"STATIC", L"语音自动开启", WS_CHILD | WS_VISIBLE,
            642, 410, 84, 24, hwnd, reinterpret_cast<HMENU>(IDC_VOICE), GetModuleHandle(nullptr), nullptr);
        CreateWindowW(L"BUTTON", L"静音", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
            646, 442, 70, 26, hwnd, reinterpret_cast<HMENU>(IDC_MUTE), GetModuleHandle(nullptr), nullptr);
        a.chatWnd = hwnd;
        SetTimer(hwnd, 1, 1200, nullptr);
        RefreshChatWindow(hwnd);
        return 0;
    }
    case WM_TIMER:
        RefreshChatWindow(hwnd);
        return 0;
    case WM_MEASUREITEM: {
        MEASUREITEMSTRUCT* mis = reinterpret_cast<MEASUREITEMSTRUCT*>(lParam);
        if (mis->CtlID == IDC_MSG_LIST && mis->itemID < static_cast<int>(a.chatMessages.size())) {
            HDC dc = GetDC(hwnd);
            RECT rc; GetClientRect(GetDlgItem(hwnd, IDC_MSG_LIST), &rc);
            mis->itemHeight = measureBubble(a.chatMessages[mis->itemID], rc.right, a.font, dc);
            ReleaseDC(hwnd, dc);
        }
        return 0;
    }
    case WM_DRAWITEM: {
        DRAWITEMSTRUCT* dis = reinterpret_cast<DRAWITEMSTRUCT*>(lParam);
        if (dis->CtlID == IDC_MSG_LIST && dis->itemID < static_cast<int>(a.chatMessages.size())) {
            paintBubble(dis, a.chatMessages[dis->itemID], a.font, a.smallFont);
        }
        return 0;
    }
    case WM_COMMAND: {
        int id = LOWORD(wParam), notify = HIWORD(wParam);
        try {
            if (id == IDC_CONV_LIST && (notify == LBN_SELCHANGE || notify == LBN_DBLCLK)) {
                g_lastChatDump.clear();
                RefreshChatWindow(hwnd);
            } else if (id == IDC_SEND) {
                wchar_t buf[300] = {0};
                GetWindowTextW(GetDlgItem(hwnd, IDC_INPUT), buf, 300);
                std::string text = toUtf8(buf);
                if (text.empty()) return 0;
                Json req = Json::object();
                req["text"] = text;
                if (g_chatConv == L"大厅公共频道") a.call("POST", "/api/lobby/chat", req);
                else a.call("POST", "/api/rooms/" + toUtf8(g_chatConv) + "/chat", req);
                SetWindowTextW(GetDlgItem(hwnd, IDC_INPUT), L"");
                g_lastChatDump.clear();
                RefreshChatWindow(hwnd);
            } else if (id == IDC_MUTE) {
                a.voice.setMuted(!a.voice.muted());
                SetWindowTextW(GetDlgItem(hwnd, IDC_MUTE), a.voice.muted() ? L"取消静音" : L"静音");
            }
        } catch (const std::exception& e) {
            MessageBoxW(hwnd, toWide(e.what()).c_str(), L"聊天", MB_OK | MB_ICONWARNING);
        }
        return 0;
    }
    case WM_DESTROY:
        KillTimer(hwnd, 1);
        a.chatWnd = nullptr;
        return 0;
    default:
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

HWND openChatWindow(HWND parent) {
    WNDCLASSEXW wc;
    std::memset(&wc, 0, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = ChatProc;
    wc.hInstance = GetModuleHandle(nullptr);
    wc.lpszClassName = L"TechMeowChatWindow";
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(wc.hInstance, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
    if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return nullptr;
    return CreateWindowW(wc.lpszClassName, (L"聊天 · " + toWide(APP_NAME)).c_str(), WS_OVERLAPPEDWINDOW,
                         160, 90, 730, 530, parent, nullptr, wc.hInstance, nullptr);
}

// ---------- 主窗口 ----------
HWND makeControl(HWND parent, const wchar_t* cls, const std::wstring& text,
                 DWORD style, int x, int y, int width, int height, int id, HFONT font) {
    HWND ctrl = CreateWindowW(cls, text.c_str(), WS_CHILD | WS_VISIBLE | style,
                           x, y, width, height, parent, reinterpret_cast<HMENU>(id),
                           GetModuleHandle(nullptr), nullptr);
    if (ctrl && font) SendMessageW(ctrl, WM_SETFONT, reinterpret_cast<WPARAM>(font), TRUE);
    return ctrl;
}

void layout(HWND hwnd, App& a) {
    RECT rc;
    GetClientRect(hwnd, &rc);
    int W = rc.right, H = rc.bottom;
    int top = 46, bottom = 30;
    int leftW = 250, rightW = 280;
    int midX = leftW + 16, midW = std::max(200, W - leftW - rightW - 48);
    int rightX = midX + midW + 16;
    int bodyH = H - top - bottom - 8;

    MoveWindow(GetDlgItem(hwnd, ID_NAME_EDIT), 56, 10, 140, 26, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_SAVE_NAME), 204, 10, 90, 26, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_VOICE_MUTE), W - 230, 10, 80, 26, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_REFRESH), W - 90, 10, 80, 26, TRUE);

    MoveWindow(GetDlgItem(hwnd, ID_LBL_GAMES), 10, top, 230, 20, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_GAME_LIST), 10, top + 24, 230, 170, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_CREATE_ROOM), 10, top + 200, 230, 28, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_LBL_ROOMS), 10, top + 238, 230, 20, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_ROOM_LIST), 10, top + 262, 230, bodyH - 322, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_JOIN_ROOM), 10, top + bodyH - 54, 230, 28, TRUE);

    MoveWindow(GetDlgItem(hwnd, ID_STAGE_TITLE), midX, top, midW, 24, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_STAGE_TEXT), midX, top + 28, midW, bodyH - 140, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_ACTION_AREA), midX, top + bodyH - 108, midW, 104, TRUE);

    MoveWindow(GetDlgItem(hwnd, ID_LBL_SEATS), rightX, top, rightW, 20, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_PLAYER_LIST), rightX, top + 24, rightW, 110, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_START_GAME), rightX, top + 140, rightW / 2 - 4, 28, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_LEAVE_ROOM), rightX + rightW / 2 + 4, top + 140, rightW / 2 - 4, 28, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_ADD_BOT), rightX, top + 174, rightW, 28, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_LBL_LOG), rightX, top + 212, rightW, 20, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_LOG_LIST), rightX, top + 236, rightW, 130, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_LBL_CHAT), rightX, top + 376, rightW, 20, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_CHAT_LIST), rightX, top + 400, rightW, bodyH - 490, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_CHAT_EDIT), rightX, top + bodyH - 84, rightW - 76, 28, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_CHAT_SEND), rightX + rightW - 70, top + bodyH - 84, 70, 28, TRUE);
    MoveWindow(GetDlgItem(hwnd, ID_STATUS), 10, H - 26, W - 20, 22, TRUE);
}

LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    App& a = *g_app;
    switch (msg) {
    case WM_CREATE: {
        a.hwnd = hwnd;
        a.font = CreateFontW(0, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET,
                             OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, DEFAULT_QUALITY,
                             DEFAULT_PITCH | FF_SWISS, L"Microsoft YaHei UI");
        a.smallFont = CreateFontW(-13, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET,
                                  OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, DEFAULT_QUALITY,
                                  DEFAULT_PITCH | FF_SWISS, L"Microsoft YaHei UI");
        makeControl(hwnd, L"STATIC", L"昵称：", WS_VISIBLE, 10, 13, 44, 20, 0, a.font);
        makeControl(hwnd, L"EDIT", L"", WS_BORDER | ES_AUTOHSCROLL, 56, 10, 140, 26, ID_NAME_EDIT, a.font);
        makeControl(hwnd, L"BUTTON", L"保存昵称", BS_PUSHBUTTON, 204, 10, 90, 26, ID_SAVE_NAME, a.font);
        makeControl(hwnd, L"BUTTON", L"静音", BS_PUSHBUTTON, 0, 10, 80, 26, ID_VOICE_MUTE, a.font);
        makeControl(hwnd, L"BUTTON", L"刷新", BS_PUSHBUTTON, 0, 10, 80, 26, ID_REFRESH, a.font);
        makeControl(hwnd, L"STATIC", L"桌游目录", WS_VISIBLE, 10, 0, 230, 20, ID_LBL_GAMES, a.font);
        makeControl(hwnd, L"LISTBOX", L"", WS_BORDER | WS_VSCROLL | LBS_NOTIFY, 10, 0, 230, 170, ID_GAME_LIST, a.font);
        makeControl(hwnd, L"BUTTON", L"创建房间", BS_PUSHBUTTON, 10, 0, 230, 28, ID_CREATE_ROOM, a.font);
        makeControl(hwnd, L"STATIC", L"房间列表", WS_VISIBLE, 10, 0, 230, 20, ID_LBL_ROOMS, a.font);
        makeControl(hwnd, L"LISTBOX", L"", WS_BORDER | WS_VSCROLL | LBS_NOTIFY, 10, 0, 230, 200, ID_ROOM_LIST, a.font);
        makeControl(hwnd, L"BUTTON", L"加入选中房间", BS_PUSHBUTTON, 10, 0, 230, 28, ID_JOIN_ROOM, a.font);
        makeControl(hwnd, L"STATIC", L"", WS_VISIBLE | SS_LEFT, 10, 0, 300, 24, ID_STAGE_TITLE, a.font);
        makeControl(hwnd, L"EDIT", L"", WS_BORDER | WS_VSCROLL | ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL,
                    0, 0, 300, 200, ID_STAGE_TEXT, a.font);
        makeControl(hwnd, L"STATIC", L"", WS_VISIBLE, 0, 0, 300, 104, ID_ACTION_AREA, a.font);
        makeControl(hwnd, L"STATIC", L"座位", WS_VISIBLE, 0, 0, 280, 20, ID_LBL_SEATS, a.font);
        makeControl(hwnd, L"LISTBOX", L"", WS_BORDER | WS_VSCROLL, 0, 0, 280, 110, ID_PLAYER_LIST, a.font);
        makeControl(hwnd, L"BUTTON", L"开始对局", BS_PUSHBUTTON, 0, 0, 120, 28, ID_START_GAME, a.font);
        makeControl(hwnd, L"BUTTON", L"离开房间", BS_PUSHBUTTON, 0, 0, 120, 28, ID_LEAVE_ROOM, a.font);
        makeControl(hwnd, L"BUTTON", L"添加服务端 AI", BS_PUSHBUTTON, 0, 0, 280, 28, ID_ADD_BOT, a.font);
        makeControl(hwnd, L"STATIC", L"行动日志", WS_VISIBLE, 0, 0, 280, 20, ID_LBL_LOG, a.font);
        makeControl(hwnd, L"LISTBOX", L"", WS_BORDER | WS_VSCROLL, 0, 0, 280, 130, ID_LOG_LIST, a.font);
        makeControl(hwnd, L"STATIC", L"聊天", WS_VISIBLE, 0, 0, 280, 20, ID_LBL_CHAT, a.font);
        makeControl(hwnd, L"LISTBOX", L"", WS_BORDER | WS_VSCROLL | LBS_OWNERDRAWVARIABLE | LBS_HASSTRINGS,
                    0, 0, 280, 100, ID_CHAT_LIST, a.font);
        makeControl(hwnd, L"EDIT", L"", WS_BORDER | ES_AUTOHSCROLL, 0, 0, 200, 28, ID_CHAT_EDIT, a.font);
        makeControl(hwnd, L"BUTTON", L"发送", BS_PUSHBUTTON, 0, 0, 70, 28, ID_CHAT_SEND, a.font);
        makeControl(hwnd, L"STATIC", L"", WS_VISIBLE | SS_LEFT, 10, 0, 400, 22, ID_STATUS, a.font);

        HMENU menu = CreateMenu();
        HMENU mView = CreatePopupMenu();
        AppendMenuW(mView, MF_STRING, IDM_SWITCH_GAME, L"切换桌游...");
        AppendMenuW(mView, MF_STRING, IDM_OPEN_CHAT, L"聊天窗口");
        AppendMenuW(mView, MF_STRING, IDM_REFRESH, L"刷新");
        AppendMenuW(menu, MF_POPUP, reinterpret_cast<UINT_PTR>(mView), L"视图");
        HMENU mHelp = CreatePopupMenu();
        AppendMenuW(mHelp, MF_STRING, IDM_GUIDE, L"桌游接入说明");
        AppendMenuW(mHelp, MF_STRING, IDM_CHANGELOG, L"更新日志");
        AppendMenuW(mHelp, MF_STRING, IDM_ABOUT, L"关于");
        AppendMenuW(mHelp, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(mHelp, MF_STRING, IDM_EXIT, L"退出");
        AppendMenuW(menu, MF_POPUP, reinterpret_cast<UINT_PTR>(mHelp), L"帮助");
        SetMenu(hwnd, menu);

        a.loadConfig();
        a.refreshAll();
        a.checkUpdate();
        return 0;
    }
    case WM_APP_SWITCH_GAME: {
        std::string selected;
        if (runLauncher(a.dataDir, a.serverUrl, selected) == 0) {
            a.selectedGame = selected;
            a.refreshGames();
            a.status("已切换桌游：" + selected);
        }
        return 0;
    }
    case WM_SIZE:
        layout(hwnd, a);
        return 0;
    case WM_MEASUREITEM: {
        MEASUREITEMSTRUCT* mis = reinterpret_cast<MEASUREITEMSTRUCT*>(lParam);
        if (mis->CtlID == ID_CHAT_LIST && mis->itemID < static_cast<int>(a.chatMessages.size())) {
            HDC dc = GetDC(hwnd);
            RECT rc; GetClientRect(GetDlgItem(hwnd, ID_CHAT_LIST), &rc);
            mis->itemHeight = measureBubble(a.chatMessages[mis->itemID], rc.right, a.font, dc);
            ReleaseDC(hwnd, dc);
        }
        return 0;
    }
    case WM_DRAWITEM: {
        DRAWITEMSTRUCT* dis = reinterpret_cast<DRAWITEMSTRUCT*>(lParam);
        if (dis->CtlID == ID_CHAT_LIST && dis->itemID < static_cast<int>(a.chatMessages.size())) {
            paintBubble(dis, a.chatMessages[dis->itemID], a.font, a.smallFont);
        }
        return 0;
    }
    case WM_COMMAND: {
        int id = LOWORD(wParam);
        int notify = HIWORD(wParam);
        try {
            if (id >= ID_ACTION_BASE && id < ID_ACTION_BASE + 1000) {
                auto it = a.actionMap.find(id);
                if (it != a.actionMap.end() && !a.currentRoom.empty()) {
                    a.call("POST", "/api/rooms/" + a.currentRoom + "/action", it->second);
                    a.refreshCurrentView();
                    a.status("操作已执行");
                }
                return 0;
            }
            switch (id) {
            case ID_SAVE_NAME:
                a.ensureIdentity();
                a.status("昵称已保存，身份：" + a.playerId);
                break;
            case ID_REFRESH:
            case IDM_REFRESH:
                a.refreshAll();
                break;
            case IDM_SWITCH_GAME:
                PostMessageW(hwnd, WM_APP_SWITCH_GAME, 0, 0);
                break;
            case IDM_OPEN_CHAT:
                if (!a.chatWnd) openChatWindow(hwnd);
                else SetForegroundWindow(a.chatWnd);
                break;
            case ID_VOICE_MUTE:
                a.voice.setMuted(!a.voice.muted());
                SetWindowTextW(GetDlgItem(hwnd, ID_VOICE_MUTE), a.voice.muted() ? L"取消静音" : L"静音");
                break;
            case ID_CREATE_ROOM: {
                int sel = a.selectedGameIndex();
                if (sel < 0 || sel >= static_cast<int>(a.gamesCatalog.size()))
                    throw std::runtime_error("请先在左侧选择一个已接入的桌游");
                Json req = Json::object();
                req["gameId"] = a.gamesCatalog[static_cast<size_t>(sel)]["id"].asString();
                Json view = a.call("POST", "/api/rooms", req);
                a.currentRoom = view["id"].asString();
                a.refreshRooms();
                a.renderView();
                a.status("已创建房间 " + a.currentRoom + "，可加入好友或添加 AI");
                break;
            }
            case ID_JOIN_ROOM: {
                int sel = static_cast<int>(SendMessageW(GetDlgItem(hwnd, ID_ROOM_LIST), LB_GETCURSEL, 0, 0));
                if (sel < 0) throw std::runtime_error("请选择一个房间");
                Json rooms = a.call("GET", "/api/rooms");
                std::string roomId = rooms[static_cast<size_t>(sel)]["id"].asString();
                Json view = a.call("POST", "/api/rooms/" + roomId + "/join");
                a.currentRoom = roomId;
                a.refreshRooms();
                a.renderView();
                a.status("已加入房间 " + roomId);
                break;
            }
            case ID_ADD_BOT:
                if (a.currentRoom.empty()) throw std::runtime_error("请先创建房间");
                a.call("POST", "/api/rooms/" + a.currentRoom + "/bots", Json::object());
                a.refreshCurrentView();
                a.status("已由服务端添加 AI 玩家");
                break;
            case ID_START_GAME:
                if (!a.currentRoom.empty()) {
                    a.call("POST", "/api/rooms/" + a.currentRoom + "/start");
                    a.refreshCurrentView();
                    a.status("对局已开始");
                }
                break;
            case ID_LEAVE_ROOM:
                if (!a.currentRoom.empty()) {
                    a.call("POST", "/api/rooms/" + a.currentRoom + "/leave");
                    a.currentRoom.clear();
                    a.currentView = Json();
                    a.renderView();
                    a.status("已离开房间");
                }
                break;
            case ID_CHAT_SEND: {
                if (a.currentRoom.empty()) throw std::runtime_error("请先进入房间");
                wchar_t buf[300] = {0};
                GetWindowTextW(GetDlgItem(hwnd, ID_CHAT_EDIT), buf, 300);
                std::string text = toUtf8(buf);
                if (text.empty()) return 0;
                Json req = Json::object();
                req["text"] = text;
                a.call("POST", "/api/rooms/" + a.currentRoom + "/chat", req);
                SetWindowTextW(GetDlgItem(hwnd, ID_CHAT_EDIT), L"");
                a.refreshCurrentView();
                break;
            }
            case IDM_GUIDE:
                MessageBoxW(hwnd,
                    L"新增桌游只需 3 步：\r\n"
                    L"1. 复制 src/games/game_template.hpp，实现 createInitialState / getView / applyAction / isFinished；\r\n"
                    L"2. 在 cpp 末尾加 BG_REGISTER_GAME(你的类名)，并在 src/main_server.cpp 引入头文件；\r\n"
                    L"3. 运行 build.bat 重新编译服务端，桌面端无需改动。\r\n\r\n"
                    L"服务端 AI：继承 GameAi 并用 BG_REGISTER_AI(类名) 注册。\r\n"
                    L"选游页目录在 data/game_catalog.json，规则接入后自动变为可进入。",
                    L"桌游接入说明", MB_OK | MB_ICONINFORMATION);
                break;
            case IDM_CHANGELOG: {
                Json cl = a.call("GET", "/api/changelog");
                std::wstring msg = L"";
                for (const auto& e : cl["entries"].asArray()) {
                    msg += toWide(e["version"].asString() + " · " + e["date"].asString() +
                                  " " + e["title"].asString()) + L"\r\n";
                    for (const auto& item : e["items"].asArray()) msg += L"  - " + toWide(item.asString()) + L"\r\n";
                    msg += L"\r\n";
                }
                MessageBoxW(hwnd, msg.c_str(), L"更新日志", MB_OK | MB_ICONINFORMATION);
                break;
            }
            case IDM_ABOUT:
                MessageBoxW(hwnd,
                    (toWide(APP_NAME + " " + VERSION + "\r\n" + VERSION_DATE +
                            "\r\n纯 C++14 桌面端 + 服务端（联机存档 / 服务端 AI / 安装包下载 / 实时语音中继），零第三方依赖。")).c_str(),
                    L"关于", MB_OK | MB_ICONINFORMATION);
                break;
            case IDM_EXIT:
                PostQuitMessage(0);
                break;
            default: break;
            }
        } catch (const std::exception& e) { a.statusErr(e); }
        (void)notify;
        return 0;
    }
    case WM_DESTROY:
        try {
            if (!a.currentRoom.empty()) a.call("POST", "/api/rooms/" + a.currentRoom + "/leave");
        } catch (...) {}
        a.voice.stop();
        if (a.chatWnd) DestroyWindow(a.chatWnd);
        if (a.font) DeleteObject(a.font);
        if (a.smallFont) DeleteObject(a.smallFont);
        PostQuitMessage(0);
        return 0;
    default:
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

} // namespace

int runDesktop(const std::string& dataDir, const std::string& serverUrl, const std::string& selectedGame) {
    WNDCLASSEXW wc;
    std::memset(&wc, 0, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = GetModuleHandle(nullptr);
    wc.lpszClassName = L"TechMeowBoardGameWindow";
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(wc.hInstance, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
    if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return 1;
    App app(dataDir, serverUrl, selectedGame);
    g_app = &app;
    HWND hwnd = CreateWindowW(wc.lpszClassName,
        toWide(APP_NAME + " " + VERSION + (serverUrl.empty() ? " · 单机" : " · 自动联机 · 语音自动开启")).c_str(),
        WS_OVERLAPPEDWINDOW, 80, 60, 1180, 720, nullptr, nullptr, wc.hInstance, nullptr);
    if (!hwnd) { g_app = nullptr; return 1; }
    ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);
    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    g_app = nullptr;
    return 0;
}

int runLauncher(const std::string& dataDir, const std::string& serverUrl, std::string& selectedGame) {
    return runLauncherImpl(dataDir, serverUrl, selectedGame);
}
