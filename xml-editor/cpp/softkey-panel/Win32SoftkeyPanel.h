#pragma once
#include "SoftkeyNavigator.h"
#include <Windows.h>
#include <functional>

namespace softkey
{
// Optional adapter for an existing Win32 window or MFC dialog (GetSafeHwnd()).
// The Navigator and host window must outlive this adapter, or call Detach().
class Win32SoftkeyPanel
{
public:
    explicit Win32SoftkeyPanel(Navigator& navigator);
    ~Win32SoftkeyPanel();
    Win32SoftkeyPanel(const Win32SoftkeyPanel&) = delete;
    Win32SoftkeyPanel& operator=(const Win32SoftkeyPanel&) = delete;

    // Areas are in the host's client coordinates. Put functionArea to the right.
    // up, down and breadcrumb are optional existing controls; they are not owned.
    // Reserve control IDs from firstControlId through firstControlId + button count.
    void Attach(HWND host, RECT roleArea, RECT functionArea,
                HWND up = nullptr, HWND down = nullptr, HWND breadcrumb = nullptr,
                HFONT font = nullptr, int firstControlId = 20000);
    void Detach();
    bool Refresh();
    bool Resize(RECT roleArea, RECT functionArea);

    // Call from the host's WM_COMMAND / MFC OnCommand. Returns true if handled.
    bool OnCommand(WPARAM wParam, LPARAM lParam);

    // true: clicking a function opens its children; false: selection + Down button.
    bool enterOnFunctionClick = true;
    std::function<void(NodeId)> onSelectionChanged;
    std::function<void(NodeId)> onLeafSelected;

private:
    struct Control { HWND window; NodeId node; };
    void ClearButtons();
    bool DrawSlots(const Slot* slots, std::size_t count, int columns,
                   const RECT& area, int& controlId);
    Navigator& navigator_;
    HWND host_ = nullptr;
    HWND up_ = nullptr;
    HWND down_ = nullptr;
    HWND breadcrumb_ = nullptr;
    HFONT font_ = nullptr;
    RECT roleArea_ = {};
    RECT functionArea_ = {};
    int firstControlId_ = 20000;
    std::vector<Control> controls_;
};
}
