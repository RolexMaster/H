#pragma once

#include "SoftkeyNavigator.h"

namespace softkey
{
enum class NavigateResult
{
    Invalid, // Missing/ambiguous position, or no role has been selected.
    Entered, // The button's direct FuncBtn children are now displayed.
    Leaf,    // The button was selected; the current depth did not change.
    Back     // backBtn was true and NavigateBack() moved up one depth.
};

// An independent value snapshot. XML strings are preserved without conversion
// to bool/int; an absent attribute is an empty string. attributes retains all
// attributes, including unknown ones and the distinction between absent/empty.
struct FuncBtnInfo
{
    int rolePos = 0;
    int pos = 0;
    int row = 0;             // 0..6, within the 7x7 function area.
    int column = 0;          // 0..6.
    std::size_t depth = 0;   // Direct children of RoleBtn are depth 0.
    std::wstring name;
    std::wstring cmdId;
    std::wstring visible;
    std::wstring popupBtn;
    std::wstring pwrCtl;
    std::wstring sliderBtn;
    std::wstring switchBtn;
    std::wstring pressed;
    std::wstring backBtn;
    Attributes attributes;
    bool selected = false;
    bool hasChildren = false;
    bool duplicatePos = false;
};

// Main-facing API, including whole-page and single-position queries.
// No window/COM initialization is required by the caller. Use on one thread.
class SoftkeyMenu
{
public:
    // A NUL-terminated path in the Windows ANSI code page (CP_ACP), such as
    // CP949 on Korean Windows. The buffer is never modified/retained.
    // Only the input path uses MBCS; XML content and returned strings stay wide.
    // Success clears the selection; failure preserves the previous document.
    bool LoadXml(char* path);

    // Open the role's first depth and clear any function selection.
    // Reopening the current role also resets its depth. Failure changes nothing.
    bool SetCurPos(int rolePos);

    // Resolve funcPos only among the CURRENT parent's direct FuncBtn children.
    // A true backBtn calls private NavigateBack() before children/leaf selection.
    // At the role root, it returns Invalid and leaves the selection unchanged.
    // Navigation produces no output. Call PrintCurDepthButtons() explicitly.
    NavigateResult NavigateTo(int funcPos);
    // Print a 7-row x 7-column grid, preserving empty slots and wrapping names.
    void PrintCurDepthButtons() const;
    std::vector<FuncBtnInfo> GetCurDepthFuncBtnInfo() const;

    // Query one direct function button on the current page without navigation/output.
    // False for pos outside 1..49, no role, missing position, or duplicate position.
    // On success, info is an independent snapshot; on failure, info is unchanged.
    bool GetCurDepthFuncBtnInfo(int funcPos, FuncBtnInfo& info) const;

private:
    // Called only by NavigateTo() when the destination has a true backBtn.
    bool NavigateBack();
    static std::size_t ConsoleCharWidth(unsigned int codepoint);
    static std::vector<std::wstring> WrapConsoleText(const std::wstring& text, std::size_t width);
    static int ParsePosition(const std::wstring& text, int maximum);
    static bool IsTrue(const std::wstring& text);
    static bool ReadXml(const char* path, Document& document, std::wstring& error);
    static bool ReportError(const std::wstring& message);
    NodeId FindRole(int rolePos) const;
    NodeId FindFunction(NodeId parent, int funcPos) const;

    Navigator navigator_{Document{}};
};
}
