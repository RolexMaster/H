#include "Win32SoftkeyPanel.h"
#include <algorithm>

#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")

namespace softkey
{
Win32SoftkeyPanel::Win32SoftkeyPanel(Navigator& navigator) : navigator_(navigator) {}
Win32SoftkeyPanel::~Win32SoftkeyPanel() { Detach(); }

void Win32SoftkeyPanel::Attach(HWND host, RECT roleArea, RECT functionArea,
                             HWND up, HWND down, HWND breadcrumb, HFONT font,
                             int firstControlId)
{
    Detach();
    host_ = host;
    roleArea_ = roleArea;
    functionArea_ = functionArea;
    up_ = up;
    down_ = down;
    breadcrumb_ = breadcrumb;
    font_ = font ? font : reinterpret_cast<HFONT>(GetStockObject(DEFAULT_GUI_FONT));
    firstControlId_ = firstControlId;
}

void Win32SoftkeyPanel::ClearButtons()
{
    for (const auto& control : controls_)
        if (IsWindow(control.window) && GetParent(control.window) == host_)
            DestroyWindow(control.window);
    controls_.clear();
}

void Win32SoftkeyPanel::Detach()
{
    ClearButtons();
    host_ = up_ = down_ = breadcrumb_ = nullptr;
    font_ = nullptr;
}

bool Win32SoftkeyPanel::DrawSlots(const Slot* slots, std::size_t count, int columns,
                                const RECT& area, int& controlId)
{
    if (area.right <= area.left || area.bottom <= area.top) return false;
    const int gap = 4;
    const int width = area.right - area.left;
    const int height = area.bottom - area.top;
    for (std::size_t i = 0; i < count; ++i)
    {
        const auto& slot = slots[i];
        const int left = area.left + width * slot.column / columns;
        const int right = area.left + width * (slot.column + 1) / columns;
        const int top = area.top + height * slot.row / 7;
        const int bottom = area.top + height * (slot.row + 1) / 7;
        const int entries = static_cast<int>((std::max)(std::size_t(1), slot.items.size()));
        for (int j = 0; j < entries; ++j)
        {
            if (controlId < 1 || controlId > 65535) return false;
            const ButtonItem* item = slot.items.empty() ? nullptr : &slot.items[static_cast<std::size_t>(j)];
            std::wstring caption = std::to_wstring(slot.pos);
            if (item) caption += L"\n" + item->text + (item->hasChildren ? L"  >" : L"");
            const int itemTop = top + (bottom - top) * j / entries;
            const int itemBottom = top + (bottom - top) * (j + 1) / entries;
            const DWORD style = WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_MULTILINE
                | ((item && (item->selected || item->currentRole)) ? BS_DEFPUSHBUTTON : BS_PUSHBUTTON);
            HWND button = CreateWindowExW(0, L"BUTTON", caption.c_str(), style,
                left, itemTop, (std::max)(1, right - left - gap), (std::max)(1, itemBottom - itemTop - gap),
                host_, reinterpret_cast<HMENU>(static_cast<INT_PTR>(controlId++)),
                reinterpret_cast<HINSTANCE>(GetWindowLongPtrW(host_, GWLP_HINSTANCE)), nullptr);
            if (!button) return false;
            controls_.push_back({button, item ? item->node : NoNode});
            SendMessageW(button, WM_SETFONT, reinterpret_cast<WPARAM>(font_), TRUE);
            EnableWindow(button, item != nullptr);
        }
    }
    return true;
}

bool Win32SoftkeyPanel::Refresh()
{
    if (!IsWindow(host_)) return false;
    const PanelView view = navigator_.View();
    ClearButtons();
    int controlId = firstControlId_;
    if (!DrawSlots(view.roles.data(), view.roles.size(), 2, roleArea_, controlId)
        || !DrawSlots(view.functions.data(), view.functions.size(), 7, functionArea_, controlId))
    {
        ClearButtons();
        return false;
    }
    if (up_) EnableWindow(up_, view.canGoUp);
    if (down_) EnableWindow(down_, view.canEnterSelected);
    if (breadcrumb_)
    {
        std::wstring path;
        for (const auto id : view.breadcrumb)
        {
            if (!path.empty()) path += L" > ";
            path += navigator_.Xml().Get(id)->Label();
        }
        SetWindowTextW(breadcrumb_, path.empty() ? L"역할 버튼을 선택하세요" : path.c_str());
    }
    InvalidateRect(host_, nullptr, TRUE);
    return true;
}

bool Win32SoftkeyPanel::Resize(RECT roleArea, RECT functionArea)
{
    roleArea_ = roleArea;
    functionArea_ = functionArea;
    return Refresh();
}

bool Win32SoftkeyPanel::OnCommand(WPARAM wParam, LPARAM lParam)
{
    if (HIWORD(wParam) != BN_CLICKED || !lParam) return false;
    const HWND clicked = reinterpret_cast<HWND>(lParam);
    bool changed = false;
    bool leaf = false;
    if (up_ && clicked == up_) changed = navigator_.GoUp();
    else if (down_ && clicked == down_) changed = navigator_.EnterSelected();
    else
    {
        const auto found = std::find_if(controls_.begin(), controls_.end(),
            [clicked](const Control& control) { return control.window == clicked; });
        if (found == controls_.end()) return false;
        const auto node = navigator_.Xml().Get(found->node);
        if (!node) return true;
        if (node->tag == L"RoleBtn" || !enterOnFunctionClick)
        {
            changed = navigator_.SelectNode(node->id);
            leaf = changed && node->tag == L"FuncBtn" && !navigator_.View().canEnterSelected;
        }
        else
        {
            const auto result = navigator_.ActivateFunction(node->id);
            changed = result != Activation::Invalid;
            leaf = result == Activation::Leaf;
        }
    }
    if (changed)
    {
        const auto id = navigator_.View().selected;
        Refresh();
        if (onSelectionChanged) onSelectionChanged(id);
        if (leaf && onLeafSelected) onLeafSelected(id);
    }
    return true;
}
}
