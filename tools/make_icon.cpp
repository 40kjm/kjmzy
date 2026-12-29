// 将航天封面 JPG 转为多尺寸 PNG-ICO（GDI+，零第三方库）
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <objbase.h>
typedef ULONG PROPID; // MinGW 头文件补声明
#include <gdiplus.h>
#include <cstdio>
#include <cstring>
#include <vector>
#include <string>
using namespace Gdiplus;

static const CLSID CLSID_PNG = { 0x557cf406, 0x1a04, 0x11d3, {0x9a,0x73,0x00,0x00,0xf8,0x1e,0xf3,0x2e} };

static std::wstring toWide(const char* s) {
    int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, nullptr, 0);
    if (n > 0) {
        std::wstring w(static_cast<size_t>(n), L'\0');
        MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, &w[0], n);
        return w;
    }
    n = MultiByteToWideChar(CP_ACP, 0, s, -1, nullptr, 0);
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_ACP, 0, s, -1, &w[0], n);
    return w;
}

int main(int argc, char** argv) {
    if (argc < 3) { std::printf("usage: make_icon <input.jpg> <output.ico>\n"); return 1; }
    GdiplusStartupInput si;
    ULONG_PTR token = 0;
    if (GdiplusStartup(&token, &si, nullptr) != Ok) return 2;
    int rc = 1;
    std::wstring inPath = toWide(argv[1]), outPath = toWide(argv[2]);
    Image* src = Image::FromFile(inPath.c_str());
    std::printf("in=%s status=%d\n", argv[1], src ? (int)src->GetLastStatus() : -1);
    if (src && src->GetLastStatus() == Ok) {
        const int sizes[] = { 16, 32, 48, 256 };
        std::vector<std::vector<unsigned char>> pngs;
        for (int sz : sizes) {
            Bitmap bmp(sz, sz, PixelFormat32bppARGB);
            Graphics g(&bmp);
            g.SetInterpolationMode(InterpolationModeHighQualityBicubic);
            g.SetSmoothingMode(SmoothingModeHighQuality);
            g.DrawImage(src, 0, 0, sz, sz);
            IStream* stream = nullptr;
            CreateStreamOnHGlobal(nullptr, TRUE, &stream);
            if (bmp.Save(stream, &CLSID_PNG, nullptr) == Ok) {
                HGLOBAL h = nullptr;
                GetHGlobalFromStream(stream, &h);
                SIZE_T len = GlobalSize(h);
                void* ptr = GlobalLock(h);
                pngs.emplace_back(static_cast<unsigned char*>(ptr), static_cast<unsigned char*>(ptr) + len);
                GlobalUnlock(h);
            }
            stream->Release();
        }
        FILE* f = _wfopen(outPath.c_str(), L"wb");
        if (f) {
            unsigned char hdr[6] = {0,0,1,0,4,0};
            fwrite(hdr, 1, 6, f);
            unsigned int off = 6 + 16 * 4;
            for (int i = 0; i < 4; ++i) {
                unsigned char e[16] = {0};
                int sz = sizes[i];
                e[0] = sz == 256 ? 0 : sz;
                e[1] = sz == 256 ? 0 : sz;
                e[2] = 0; e[3] = 0;
                e[4] = 1; e[5] = 0;
                e[6] = 32; e[7] = 0;
                unsigned int len = static_cast<unsigned int>(pngs[i].size());
                memcpy(e + 8, &len, 4);
                memcpy(e + 12, &off, 4);
                fwrite(e, 1, 16, f);
                off += len;
            }
            for (auto& p : pngs) fwrite(p.data(), 1, p.size(), f);
            fclose(f);
            std::printf("ICON_OK\n");
            rc = 0;
        }
        delete src;
    }
    GdiplusShutdown(token);
    return rc;
}
