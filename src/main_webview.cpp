// 科技喵桌游 Windows 下载版：纯 C++ WebView2 壳
// 直接连接当前线上后端，与 Android APK / PWA 共用同一套内核、账户与存档。
#include <windows.h>
#include <objbase.h>
#include <shellapi.h>
#include <shlobj.h>
#include <wchar.h>
#include "WebView2.h"
#include "meta.hpp"

static const wchar_t* BACKEND_URL =
    L"https://techmeow-boardgame.app.workbuddy.host/?sharecode=D2YIHDXHKW";
static const wchar_t* CLASS_NAME = L"TechMeowBoardGameWebView2";
static HWND g_hwnd = nullptr;
static ICoreWebView2Controller* g_controller = nullptr;

static void OpenInBrowser() {
    ShellExecuteW(nullptr, L"open", BACKEND_URL, nullptr, nullptr, SW_SHOWNORMAL);
}

struct ControllerHandler : ICoreWebView2CreateCoreWebView2ControllerCompletedHandler {
    ULONG ref = 1;
    STDMETHOD(QueryInterface)(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler) {
            *ppv = static_cast<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }
    STDMETHOD_(ULONG, AddRef)() override { return InterlockedIncrement(&ref); }
    STDMETHOD_(ULONG, Release)() override {
        ULONG r = InterlockedDecrement(&ref);
        if (!r) delete this;
        return r;
    }
    STDMETHOD(Invoke)(HRESULT hr, ICoreWebView2Controller* controller) override {
        if (FAILED(hr) || !controller) { OpenInBrowser(); return S_OK; }
        g_controller = controller;
        g_controller->AddRef();
        RECT rc;
        GetClientRect(g_hwnd, &rc);
        g_controller->put_Bounds(RECT{0, 0, rc.right, rc.bottom});
        ICoreWebView2* web = nullptr;
        if (SUCCEEDED(g_controller->get_CoreWebView2(&web)) && web) {
            web->Navigate(BACKEND_URL);
            web->Release();
        }
        g_controller->put_IsVisible(TRUE);
        return S_OK;
    }
};

struct EnvHandler : ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {
    ULONG ref = 1;
    STDMETHOD(QueryInterface)(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler) {
            *ppv = static_cast<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }
    STDMETHOD_(ULONG, AddRef)() override { return InterlockedIncrement(&ref); }
    STDMETHOD_(ULONG, Release)() override {
        ULONG r = InterlockedDecrement(&ref);
        if (!r) delete this;
        return r;
    }
    STDMETHOD(Invoke)(HRESULT hr, ICoreWebView2Environment* env) override {
        if (FAILED(hr) || !env) { OpenInBrowser(); return S_OK; }
        auto* ch = new (std::nothrow) ControllerHandler();
        if (!ch) return E_OUTOFMEMORY;
        return env->CreateCoreWebView2Controller(g_hwnd, ch);
    }
};

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_SIZE:
        if (g_controller) {
            RECT rc;
            GetClientRect(hwnd, &rc);
            g_controller->put_Bounds(RECT{0, 0, rc.right, rc.bottom});
        }
        return 0;
    case WM_CLOSE:
        if (g_controller) {
            g_controller->Close();
            g_controller->Release();
            g_controller = nullptr;
        }
        DestroyWindow(hwnd);
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    default:
        return DefWindowProcW(hwnd, msg, wp, lp);
    }
}

static void InitWebView2() {
    wchar_t base[MAX_PATH] = {0};
    if (FAILED(SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, base))) return;
    wchar_t dir[MAX_PATH];
    swprintf(dir, MAX_PATH, L"%s\\TechMeowBoardGame", base);
    CreateDirectoryW(dir, nullptr);
    auto* eh = new (std::nothrow) EnvHandler();
    if (!eh) { OpenInBrowser(); return; }
    HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(nullptr, dir, nullptr, eh);
    eh->Release();
    if (FAILED(hr)) OpenInBrowser();
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE, LPSTR, int nCmdShow) {
    (void)nCmdShow;
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(1));
    wc.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512));
    wc.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
    wc.lpszClassName = CLASS_NAME;
    wc.hIconSm = wc.hIcon;
    if (!RegisterClassExW(&wc)) { OpenInBrowser(); CoUninitialize(); return 1; }

    g_hwnd = CreateWindowExW(0, CLASS_NAME, L"科技喵桌游", WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT, CW_USEDEFAULT, 1280, 820, nullptr, nullptr, hInst, nullptr);
    if (!g_hwnd) { OpenInBrowser(); CoUninitialize(); return 1; }
    ShowWindow(g_hwnd, SW_SHOWMAXIMIZED);
    UpdateWindow(g_hwnd);
    InitWebView2();

    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    CoUninitialize();
    return 0;
}
