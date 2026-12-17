#pragma once

#include "SoftkeyNavigator.h"

namespace softkey
{
enum class NavigateResult
{
    Invalid, // Missing/ambiguous position, or no role has been selected.
    Entered, // A child page or an explicit targetPath page is now displayed.
    Leaf,    // The button was selected; the current depth did not change.
    Back     // backBtn was true and NavigateBack() moved up one depth.
};

// An independent value snapshot. Strings use Windows ANSI (CP_ACP, e.g. CP949),
// without conversion to bool/int; an absent attribute is empty. attributes retains all
// attributes, including unknown ones and the distinction between absent/empty.
// After ApplyServiceVisibility(), visible and attributes["visible"] both contain
// the applied O/X value. Fetch new snapshots after changing the service selection.
struct FuncBtnInfo
{
    int rolePos = 0;
    int pos = 0;
    int row = 0;             // 0..6, within the 7x7 function area.
    int column = 0;          // 0..6.
    std::size_t depth = 0;   // Direct children of RoleBtn are depth 0.
    std::string name;
    std::string cmdId;
    std::string visible;
    std::string popupBtn;
    std::string pwrCtl;
    std::string sliderBtn;
    std::string switchBtn;
    std::string pressed;
    std::string backBtn;
    std::string targetPath; // Absolute page path, e.g. "6/28/2"; empty = normal button.
    Attributes attributes;
    bool selected = false;
    bool hasChildren = false;
    bool duplicatePos = false;
};

// RoleBtn attributes use the same CP_ACP snapshot rules as FuncBtnInfo.
struct RoleBtnInfo
{
    int pos = 0;
    std::string name;
    std::string cmdId;
    std::string visible;
    std::string popupBtn;
    std::string pwrCtl;
    std::string sliderBtn;
    std::string switchBtn;
    std::string pressed;
    std::string backBtn;
    Attributes attributes;
    bool selected = false; // The current role, including while inside its submenus.
    bool hasChildren = false; // Has direct FuncBtn children.
    bool duplicatePos = false;
};

// One pre-creatable 7x7 menu page, independent of the current navigation state.
// path identifies the PARENT whose direct function buttons fill this page:
// {rolePos}, {rolePos, funcPos}, {rolePos, funcPos, funcPos}, ...
struct MenuPageInfo
{
    std::vector<int> path;
    std::size_t depth = 0; // path.size() - 1; a role's first page is depth 0.
    std::vector<FuncBtnInfo> buttons; // Numeric pos order; use pos - 1 for a UI slot.
};

enum class VisibilityIssueKind { MissingName, NoMatch, Ambiguous };

struct ServiceVisibilityIssue
{
    int serviceId = 0;
    NodeId sourceNode = NoNode; // UserSKP element ID.
    std::vector<std::string> namePath;
    VisibilityIssueKind kind = VisibilityIssueKind::NoMatch;
    std::vector<NodeId> candidates; // Template element IDs when ambiguous.
};

struct ServiceVisibilityDiagnostics
{
    std::vector<int> missingServiceIds;
    std::vector<ServiceVisibilityIssue> issues;
    std::string error; // A paired load is required before applying service visibility.
    bool ok() const { return error.empty() && missingServiceIds.empty() && issues.empty(); }
};

// Main-facing API, including whole-page and single-position queries.
// No window/COM initialization is required by the caller. Use on one thread.
class SoftkeyMenu
{
public:
    // A NUL-terminated path in the Windows ANSI code page (CP_ACP), such as
    // CP949 on Korean Windows. The buffer is never modified/retained.
    // Returned names/attributes also use CP_ACP std::string (printf "%s").
    // XML text not representable in CP_ACP is rejected instead of corrupted.
    // Success clears selection and rebuilds page/targetPath caches. A nonempty
    // targetPath must name a unique page (not a leaf/back button); invalid links
    // fail the load and preserve the previous document, selection and caches.
    bool LoadXml(char* path);

    // Load a template (Service/User) and a UserSKP document (Service/userservice)
    // as one snapshot. An empty Service is a valid empty UserSKP document.
    // Both paths follow the same Windows ANSI convention as the single-file API.
    // UserSKP service IDs must be decimal integers in 0..INT_MAX; leading zeros
    // are ignored. Invalid IDs fail the load and preserve the previous state.
    bool LoadXml(const char* templatePath, const char* userSkpPath);

    // Read-only element tree of the paired file, valid until the next successful
    // load. Root() is NoNode before a paired load and after a single-file load.
    const Document& GetUserSkpDocument() const { return userSkp_; }

    // Apply the union of integer service IDs to all role/function info getters,
    // including attributes["visible"]. Empty selection applies all X; duplicate
    // IDs are processed once. Each success replaces the previous selection.
    // Names match exactly, including case and whitespace. A direct UserSKP function
    // may omit ancestors only when its name is unique within its matched role.
    // Only explicitly matched buttons receive O; descendants/ancestors are not
    // implicitly enabled. False means nothing was applied (missing service,
    // unmatched/ambiguous name, or no paired load). Optional diagnostics are
    // replaced on every call. XML files and navigation state are unchanged.
    // Successful LoadXml restores original XML visibility; failed loads preserve
    // applied visibility. Re-query existing value snapshots after a successful apply.
    bool ApplyServiceVisibility(const std::vector<int>& serviceIds,
                                ServiceVisibilityDiagnostics* diagnostics = nullptr);

    // Open the role's first depth and clear any function selection.
    // Reopening the current role also resets its depth. Failure changes nothing.
    bool SetCurPos(int rolePos);

    // Current RoleBtn pos, including while inside its nested function pages.
    // Returns 0 before role selection or after a successful LoadXml().
    // Failed selection/load preserve it; targetPath can move to another role.
    // Read-only; does not navigate, change selection or print.
    int GetCurPos() const;

    // Resolve funcPos only among the CURRENT parent's direct FuncBtn children.
    // A true backBtn calls private NavigateBack() before children/leaf selection.
    // Then a nonempty targetPath opens its cached destination page (Entered).
    // Back moves to the destination's XML parent, not to a navigation history entry.
    // At the role root, back returns Invalid and leaves the selection unchanged.
    // Navigation produces no output. Call PrintCurDepthButtons() explicitly.
    NavigateResult NavigateTo(int funcPos);
    // Print a 7-row x 7-column grid, preserving empty slots and wrapping names.
    void PrintCurDepthButtons() const;
    std::vector<FuncBtnInfo> GetCurDepthFuncBtnInfo() const;

    // Query one direct function button on the current page without navigation/output.
    // False for pos outside 1..49, no role, missing position, or duplicate position.
    // On success, info is an independent snapshot; on failure, info is unchanged.
    bool GetCurDepthFuncBtnInfo(int funcPos, FuncBtnInfo& info) const;

    // Absolute XML path: RoleBtn pos followed by one or more direct FuncBtn pos.
    // Returns the final button, including leaf/submenu/back buttons, without activation.
    // Works before role selection and never changes the current role/path/selection.
    // False for short, invalid, missing or ambiguous paths; info stays unchanged.
    // info.depth describes the target's parent page (path.size() - 2), not the current page.
    // No console output; backBtn is read as data and does not navigate backwards.
    bool GetFuncBtnInfoByPath(const std::vector<int>& path, FuncBtnInfo& info) const;

    // Query all RoleBtn elements directly under User, even before SetCurPos().
    // Positive int positions only; no panel-slot limit. Sorted by numeric pos,
    // with duplicates retained in XML order. No navigation or console output.
    std::vector<RoleBtnInfo> GetRoleBtnInfo() const;

    // False for nonpositive, missing or duplicate pos; info is unchanged.
    // On success, info is an independent snapshot. Does not select the role.
    bool GetRoleBtnInfo(int rolePos, RoleBtnInfo& info) const;

    // Snapshot of the displayed menu path: RoleBtn pos, then entered FuncBtn pos.
    // Empty before role selection. Leaf/back button positions are not appended.
    // Both queries preserve navigation/selection and produce no console output.
    std::vector<int> GetCurPath() const;

    // -1 when no role is selected; 0 at the role's first page; +1 per submenu.
    int GetCurDepth() const;

    // All reachable pages, before or after SetCurPos(), without navigation/output.
    // Depth-first preorder, roles and siblings in ascending numeric pos order.
    // Includes hidden buttons/roles and empty role pages. A submenu with direct
    // FuncBtn children is a page even if all of its child positions are invalid.
    // Invalid/duplicate role positions and invalid/duplicate submenu positions
    // cannot be entered, so their descendant pages are excluded. True backBtn
    // buttons remain in the parent page but never create a child page.
    // buttons preserves duplicate entries with duplicatePos=true, like the
    // current-page getter. No arbitrary duplicate is chosen for a UI slot.
    // Snapshots own all data; refresh the page/dialog mapping after XML reload.
    std::vector<MenuPageInfo> GetAllPageInfo() const;

    // Same page count as GetAllPageInfo().size(), without copying button attributes.
    // Returns 0 before loading or when no unambiguous valid roles exist.
    std::size_t GetPageCount() const;

    // Zero-based index into GetAllPageInfo(), for an exact page-parent path:
    // {rolePos}, {rolePos, funcPos}, {rolePos, funcPos, funcPos}, ...
    // Returns -1 when unloaded or the path does not identify a reachable page
    // (including empty, invalid, ambiguous, leaf and back-button paths).
    // Works before role selection; never navigates or prints. Index ordering
    // is stable until a successful LoadXml(). Keep dialogs in the same order
    // as GetAllPageInfo(), and rebuild their mapping after a successful reload.
    int FindPageIndex(const std::vector<int>& path) const;

private:
    struct ServiceButton
    {
        NodeId node = NoNode;
        NodeId parentButton = NoNode;
        std::vector<std::string> namePath;
    };
    struct PageLocation
    {
        NodeId parent = NoNode;
        std::vector<int> path;
    };
    using FunctionSlots = std::array<std::vector<NodeId>, 49>;
    FunctionSlots GetFunctionSlots(NodeId parent) const;
    bool HasFunctionChildren(NodeId parent) const;
    std::vector<PageLocation> CollectPageLocations() const;
    bool BuildNavigationIndex(std::string& error);
    bool LoadDocuments(const char* templatePath, const char* userSkpPath);
    bool BuildServiceVisibilityIndex(std::string& error);
    static std::vector<ServiceButton> CollectVisibilityButtons(const Document& document, NodeId role);
    std::string EffectiveVisibility(NodeId node) const;
    static bool ParseTargetPath(const std::string& text, std::vector<int>& path);

    // Called only by NavigateTo() when the destination has a true backBtn.
    bool NavigateBack();
    static std::size_t ConsoleCharWidth(unsigned int codepoint);
    static std::vector<std::string> WrapConsoleText(const std::string& text, std::size_t width);
    static int ParsePosition(const std::string& text, int maximum);
    static bool IsTrue(const std::string& text);
    static bool ReadXml(const char* path, Document& document, std::string& error);
    static bool ReportError(const std::string& message);
    NodeId FindRole(int rolePos) const;
    NodeId FindFunction(NodeId parent, int funcPos) const;
    FuncBtnInfo MakeFuncBtnInfo(NodeId node, int rolePos, std::size_t depth,
                               NodeId selected, bool duplicatePos) const;

    Navigator navigator_{Document{}};
    Document userSkp_;
    struct ServiceVisibilityIndex
    {
        std::vector<std::size_t> matchedButtons;
        std::vector<ServiceVisibilityIssue> issues;
    };
    std::vector<ServiceButton> visibilityButtons_;
    std::map<int, ServiceVisibilityIndex> serviceVisibility_;
    std::vector<char> appliedVisibility_; // NodeId-indexed O/X; empty = original XML.
    std::vector<PageLocation> pages_;
    std::map<std::vector<int>, int> pageIndices_;
    std::vector<NodeId> targetPages_; // Indexed by source NodeId, resolved once on load.
};
}
