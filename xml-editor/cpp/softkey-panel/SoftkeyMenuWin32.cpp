#include "stdafx.h"
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <Windows.h>
#include <objbase.h>
#include "SoftkeyMenu.h"
#include <cstdio>
#include <stdexcept>
#include <vector>

#pragma comment(lib, "ole32.lib")

namespace softkey
{
bool SoftkeyMenu::ReportError(const std::string& message)
{
    const std::string text = "SoftkeyMenu: " + message + "\n";
    std::fprintf(stderr, "%s", text.c_str());
    OutputDebugStringA(text.c_str()); // Visible in an MFC debug session without a console.
    return false;
}

bool SoftkeyMenu::ReadXml(const char* path, Document& document, std::string& error)
{
    const HRESULT initialized = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (FAILED(initialized) && initialized != RPC_E_CHANGED_MODE)
    {
        error = "COM initialization failed (HRESULT " + std::to_string(initialized) + ").";
        return false;
    }
    // An existing MTA/other apartment remains in use on RPC_E_CHANGED_MODE.
    // Balance S_OK and S_FALSE, but never uninitialize someone else's COM call.
    struct ComCleanup
    {
        bool owned;
        ~ComCleanup() { if (owned) CoUninitialize(); }
    } cleanup{SUCCEEDED(initialized)};
    return LoadXmlFile(path, document, error);
}

std::vector<std::string> SoftkeyMenu::WrapConsoleText(const std::string& text, std::size_t width)
{
    // Decode only for measuring glyph width; output and API strings remain MBCS.
    if (text.empty()) return {std::string(width, ' ')};
    const int count = MultiByteToWideChar(CP_ACP, MB_ERR_INVALID_CHARS,
        text.data(), static_cast<int>(text.size()), nullptr, 0);
    if (!count) throw std::runtime_error("Invalid MBCS console text");
    std::vector<wchar_t> wide(static_cast<std::size_t>(count));
    if (!MultiByteToWideChar(CP_ACP, MB_ERR_INVALID_CHARS, text.data(),
        static_cast<int>(text.size()), wide.data(), count))
        throw std::runtime_error("Console text conversion failed");
    std::vector<std::string> lines;
    std::string line;
    std::size_t columns = 0;
    const auto flush = [&]()
    {
        lines.push_back(line + std::string(width - columns, ' '));
        line.clear();
        columns = 0;
    };
    for (std::size_t i = 0; i < wide.size();)
    {
        unsigned int c = static_cast<unsigned int>(wide[i]);
        std::size_t units = 1;
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < wide.size())
        {
            const auto low = static_cast<unsigned int>(wide[i + 1]);
            if (low >= 0xdc00 && low <= 0xdfff)
            {
                c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
                units = 2;
            }
        }
        if (c == '\r' || c == '\n')
        {
            if (c == '\r' && i + 1 < wide.size() && wide[i + 1] == '\n') ++i;
            flush();
        }
        else
        {
            const bool control = c < 0x20 || (c >= 0x7f && c <= 0x9f);
            const auto glyphWidth = control ? 1 : ConsoleCharWidth(c);
            if (columns + glyphWidth > width) flush();
            if (control) line += ' ';
            else
            {
                char encoded[8];
                const int bytes = WideCharToMultiByte(CP_ACP, 0, wide.data() + i,
                    static_cast<int>(units), encoded, sizeof(encoded), nullptr, nullptr);
                if (!bytes) throw std::runtime_error("Console glyph conversion failed");
                line.append(encoded, static_cast<std::size_t>(bytes));
            }
            columns += glyphWidth;
        }
        i += units;
    }
    flush();
    return lines;
}
}
