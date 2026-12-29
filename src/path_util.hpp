#pragma once
// Windows 中文路径安全读写：UTF-8 字符串 <-> UTF-16 Win32 API
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>

namespace bg {

inline std::wstring utf8ToWide(const std::string& s) {
    if (s.empty()) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), &w[0], n);
    return w;
}

inline std::string wideToUtf8(const std::wstring& w) {
    if (w.empty()) return "";
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    std::string s(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), &s[0], n, nullptr, nullptr);
    return s;
}

inline FILE* fopenUtf8(const std::string& path, const wchar_t* mode) {
    return _wfopen(utf8ToWide(path).c_str(), mode);
}

inline bool readFileUtf8(const std::string& path, std::string& out) {
    FILE* f = fopenUtf8(path, L"rb");
    if (!f) return false;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return false; }
    long sz = ftell(f);
    if (sz < 0) { fclose(f); return false; }
    fseek(f, 0, SEEK_SET);
    out.resize(static_cast<size_t>(sz));
    size_t n = out.empty() ? 0 : fread(&out[0], 1, out.size(), f);
    fclose(f);
    out.resize(n);
    return true;
}

inline bool writeFileUtf8(const std::string& path, const std::string& data) {
    FILE* f = fopenUtf8(path, L"wb");
    if (!f) return false;
    size_t n = data.empty() ? 0 : fwrite(data.data(), 1, data.size(), f);
    fclose(f);
    return n == data.size();
}

inline bool fileExistsUtf8(const std::string& path) {
    return GetFileAttributesW(utf8ToWide(path).c_str()) != INVALID_FILE_ATTRIBUTES;
}

inline bool removeFileUtf8(const std::string& path) {
    return _wremove(utf8ToWide(path).c_str()) == 0;
}

inline bool renameFileUtf8(const std::string& from, const std::string& to) {
    return _wrename(utf8ToWide(from).c_str(), utf8ToWide(to).c_str()) == 0;
}

} // namespace bg
