#include "SoftkeyMenu.h"
#include <iostream>
#include <limits>
#include <utility>

namespace softkey
{
int SoftkeyMenu::ParsePosition(const std::wstring& text, int maximum)
{
    if (text.empty()) return 0;
    int value = 0;
    for (const wchar_t c : text)
    {
        if (c < L'0' || c > L'9') return 0;
        const int digit = c - L'0';
        if (value > (maximum - digit) / 10) return 0;
        value = value * 10 + digit;
    }
    return value >= 1 && value <= maximum ? value : 0;
}

bool SoftkeyMenu::ReportError(const std::wstring& message)
{
    std::wcerr << L"SoftkeyMenu: " << message << L'\n';
    return false;
}

bool SoftkeyMenu::IsTrue(const std::wstring& text)
{
    const auto first = text.find_first_not_of(L" \t\r\n");
    if (first == std::wstring::npos) return false;
    const auto last = text.find_last_not_of(L" \t\r\n");
    auto value = text.substr(first, last - first + 1);
    for (auto& c : value)
        if (c >= L'A' && c <= L'Z') c = static_cast<wchar_t>(c - L'A' + L'a');
    return value == L"o" || value == L"true";
}

bool SoftkeyMenu::LoadXml(char* path)
{
    if (!path || !*path) return ReportError(L"XML path is empty.");
    Document document;
    std::wstring error;
    if (!ReadXml(path, document, error)) return ReportError(error);
    navigator_.Reset(std::move(document));
    return true;
}

NodeId SoftkeyMenu::FindRole(int rolePos) const
{
    if (rolePos < 1) return NoNode;
    const auto& document = navigator_.Xml();
    NodeId match = NoNode;
    for (NodeId id = 0; id < document.Size(); ++id)
    {
        const auto* node = document.Get(id);
        const auto* parent = document.Get(node->parent);
        if (node->tag != L"RoleBtn" || !parent || parent->tag != L"User"
            || ParsePosition(node->Attribute(L"pos"), (std::numeric_limits<int>::max)()) != rolePos)
            continue;
        if (match != NoNode) return NoNode; // Ambiguous: never select arbitrarily.
        match = id;
    }
    return match;
}

NodeId SoftkeyMenu::FindFunction(NodeId parent, int funcPos) const
{
    if (funcPos < 1 || funcPos > 49) return NoNode;
    const auto& document = navigator_.Xml();
    const auto* element = document.Get(parent);
    if (!element) return NoNode;
    NodeId match = NoNode;
    for (const auto id : element->children)
    {
        const auto* node = document.Get(id);
        if (node->tag != L"FuncBtn" || ParsePosition(node->Attribute(L"pos"), 49) != funcPos)
            continue;
        if (match != NoNode) return NoNode;
        match = id;
    }
    return match;
}

bool SoftkeyMenu::SetCurPos(int rolePos)
{
    const NodeId role = FindRole(rolePos);
    return role != NoNode && navigator_.SelectNode(role);
}

NavigateResult SoftkeyMenu::NavigateTo(int funcPos)
{
    NavigateResult result = NavigateResult::Invalid;
    const NodeId target = FindFunction(navigator_.View().currentParent, funcPos);
    if (target != NoNode)
    {
        // Inspect the destination before selecting/entering it, so a back button
        // with children still goes UP and a failed back leaves the state untouched.
        if (IsTrue(navigator_.Xml().Get(target)->Attribute(L"backBtn")))
            result = NavigateBack() ? NavigateResult::Back : NavigateResult::Invalid;
        else
        {
            switch (navigator_.ActivateFunction(target))
            {
            case Activation::Entered: result = NavigateResult::Entered; break;
            case Activation::Leaf: result = NavigateResult::Leaf; break;
            default: break;
            }
        }
    }
    return result;
}

bool SoftkeyMenu::NavigateBack()
{
    return navigator_.GoUp();
}

std::vector<FuncBtnInfo> SoftkeyMenu::GetCurDepthFuncBtnInfo() const
{
    const auto view = navigator_.View();
    const auto* role = navigator_.Xml().Get(view.currentRole);
    std::vector<FuncBtnInfo> result;
    if (!role) return result;
    const int rolePos = ParsePosition(role->Attribute(L"pos"), (std::numeric_limits<int>::max)());
    // Slot order is numeric pos order; duplicates retain their XML order.
    for (const auto& slot : view.functions)
    {
        for (const auto& item : slot.items)
        {
            const auto& node = *navigator_.Xml().Get(item.node);
            FuncBtnInfo info;
            info.rolePos = rolePos;
            info.pos = slot.pos;
            info.row = slot.row;
            info.column = slot.column;
            info.depth = view.breadcrumb.empty() ? 0 : view.breadcrumb.size() - 1;
            info.name = item.text;
            info.cmdId = node.Attribute(L"cmdId");
            info.visible = node.Attribute(L"visible");
            info.popupBtn = node.Attribute(L"popupBtn");
            info.pwrCtl = node.Attribute(L"pwrCtl");
            info.sliderBtn = node.Attribute(L"sliderBtn");
            info.switchBtn = node.Attribute(L"switchBtn");
            info.pressed = node.Attribute(L"pressed");
            info.backBtn = node.Attribute(L"backBtn");
            info.attributes = node.attributes;
            info.selected = item.selected;
            info.hasChildren = item.hasChildren;
            info.duplicatePos = slot.items.size() > 1;
            result.push_back(std::move(info));
        }
    }
    return result;
}

bool SoftkeyMenu::GetCurDepthFuncBtnInfo(int funcPos, FuncBtnInfo& info) const
{
    if (funcPos < 1 || funcPos > 49) return false;
    // Reuse the whole-page snapshot so both overloads expose identical fields.
    for (auto& button : GetCurDepthFuncBtnInfo())
    {
        if (button.pos != funcPos) continue;
        if (button.duplicatePos) return false;
        info = std::move(button);
        return true;
    }
    return false;
}

void SoftkeyMenu::PrintCurDepthButtons() const
{
    const auto view = navigator_.View();
    if (view.currentRole == NoNode)
    {
        std::wcout << L"No role selected. Call SetCurPos(rolePos).\n";
        return;
    }
    std::wcout << L"Path: ";
    for (std::size_t i = 0; i < view.breadcrumb.size(); ++i)
    {
        if (i) std::wcout << L" > ";
        std::wcout << navigator_.Xml().Get(view.breadcrumb[i])->Label();
    }
    std::wcout << L"\nDepth: " << (view.breadcrumb.size() - 1) << L'\n';
    const auto buttons = GetCurDepthFuncBtnInfo();
    if (buttons.empty()) std::wcout << L"(No displayable function buttons)\n";
    for (const auto& button : buttons)
    {
        std::wcout << (button.selected ? L"* " : L"  ")
            << L"pos=" << button.pos << L" [" << button.row << L"," << button.column << L"] "
            << button.name << L"  cmdId=" << button.cmdId << L"  visible=" << button.visible
            << L"  backBtn=" << button.backBtn
            << (IsTrue(button.backBtn) ? L"  [back]" : button.hasChildren ? L"  [submenu]" : L"  [leaf]")
            << (button.duplicatePos ? L"  [duplicate pos: navigation disabled]" : L"") << L'\n';
    }
    // The legacy view also reports 14-slot role placement warnings. This API
    // selects roles by XML pos without a 14-role display limit, so report only
    // the currently displayed parent's function placement problems here.
    for (const auto& issue : view.issues)
    {
        const auto* node = navigator_.Xml().Get(issue.node);
        if (node && node->tag == L"FuncBtn" && node->parent == view.currentParent)
            std::wcout << L"Warning: " << node->Label() << L": " << issue.message << L'\n';
    }
}
}
