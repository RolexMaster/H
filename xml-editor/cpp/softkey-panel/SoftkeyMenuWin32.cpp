#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <objbase.h>
#include "SoftkeyMenu.h"
#include <vector>

#pragma comment(lib, "ole32.lib")

namespace softkey
{
bool SoftkeyMenu::ReadXml(const char* path, Document& document, std::wstring& error)
{
    // Be explicit about char* encoding; do not guess UTF-8 versus the system ACP.
    const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, nullptr, 0);
    if (!length) { error = L"XML path is not valid UTF-8."; return false; }
    std::vector<wchar_t> widePath(static_cast<std::size_t>(length));
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, widePath.data(), length))
    {
        error = L"Could not convert the XML path to UTF-16.";
        return false;
    }

    const HRESULT initialized = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (FAILED(initialized) && initialized != RPC_E_CHANGED_MODE)
    {
        error = L"COM initialization failed (HRESULT " + std::to_wstring(initialized) + L").";
        return false;
    }
    // An existing MTA/other apartment remains in use on RPC_E_CHANGED_MODE.
    // Balance S_OK and S_FALSE, but never uninitialize someone else's COM call.
    struct ComCleanup
    {
        bool owned;
        ~ComCleanup() { if (owned) CoUninitialize(); }
    } cleanup{SUCCEEDED(initialized)};
    return LoadXmlFile(widePath.data(), document, error);
}
}
