#include "stdafx.h"
#include "SoftkeyMenu.h"
#include <algorithm>
#include <cstdio>
#include <functional>
#include <limits>
#include <set>
#include <utility>

namespace softkey
{
namespace
{
int ParseServiceId(const std::string& text)
{
    if (text.empty()) return -1;
    int value = 0;
    for (const char c : text)
    {
        if (c < '0' || c > '9') return -1;
        const int digit = c - '0';
        if (value > ((std::numeric_limits<int>::max)() - digit) / 10) return -1;
        value = value * 10 + digit;
    }
    return value;
}

bool HasServiceLayout(const Document& document, const char* childTag, bool allowEmpty)
{
    const auto* root = document.Get(document.Root());
    if (!root || root->tag != "Service") return false;
    if (root->children.empty()) return allowEmpty;
    return std::any_of(root->children.begin(), root->children.end(), [&](NodeId id) {
        return document.Get(id)->tag == childTag;
    });
}
}

int SoftkeyMenu::ParsePosition(const std::string& text, int maximum)
{
    if (text.empty()) return 0;
    int value = 0;
    for (const char c : text)
    {
        if (c < '0' || c > '9') return 0;
        const int digit = c - '0';
        if (value > (maximum - digit) / 10) return 0;
        value = value * 10 + digit;
    }
    return value >= 1 && value <= maximum ? value : 0;
}

bool SoftkeyMenu::IsTrue(const std::string& text)
{
    const auto first = text.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return false;
    const auto last = text.find_last_not_of(" \t\r\n");
    auto value = text.substr(first, last - first + 1);
    for (auto& c : value)
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    return value == "o" || value == "true";
}

bool SoftkeyMenu::LoadXml(char* path)
{
    return LoadDocuments(path, nullptr);
}

bool SoftkeyMenu::LoadXml(const char* templatePath, const char* userSkpPath)
{
    if (!userSkpPath || !*userSkpPath) return ReportError("UserSKP XML path is empty.");
    return LoadDocuments(templatePath, userSkpPath);
}

bool SoftkeyMenu::LoadDocuments(const char* templatePath, const char* userSkpPath)
{
    if (!templatePath || !*templatePath) return ReportError("XML path is empty.");
    Document document;
    std::string error;
    if (!ReadXml(templatePath, document, error)) return ReportError(error);
    if (userSkpPath && !HasServiceLayout(document, "User", false))
        return ReportError(std::string(templatePath) + ": expected Service/User in the template.");
    SoftkeyMenu candidate;
    candidate.navigator_.Reset(std::move(document));
    if (!candidate.BuildNavigationIndex(error)) return ReportError(error);
    if (userSkpPath)
    {
        if (!ReadXml(userSkpPath, candidate.userSkp_, error))
            return ReportError("UserSKP: " + error);
        if (!HasServiceLayout(candidate.userSkp_, "userservice", true))
            return ReportError(std::string(userSkpPath) + ": expected Service/userservice or an empty Service.");
        if (!candidate.BuildServiceVisibilityIndex(error)) return ReportError(error);
    }
    *this = std::move(candidate);
    return true;
}

std::vector<SoftkeyMenu::ServiceButton> SoftkeyMenu::CollectVisibilityButtons(const Document& document, NodeId role)
{
    std::vector<ServiceButton> result;
    std::function<void(NodeId, std::size_t)> visit = [&](NodeId id, std::size_t parent) {
        const auto& node = *document.Get(id);
        if (node.tag == "RoleBtn" && id != role) return;
        if (id == role || node.tag == "FuncBtn")
        {
            ServiceButton button;
            if (parent != NoNode)
            {
                button.parentButton = result[parent].node;
                button.namePath = result[parent].namePath;
            }
            button.node = id;
            button.namePath.push_back(node.Attribute("name"));
            parent = result.size();
            result.push_back(std::move(button));
        }
        for (const auto child : node.children) visit(child, parent);
    };
    visit(role, NoNode);
    return result;
}

bool SoftkeyMenu::BuildServiceVisibilityIndex(std::string& error)
{
    visibilityButtons_.clear();
    serviceVisibility_.clear();
    const auto& document = navigator_.Xml();
    using NamePath = std::vector<std::string>;
    std::map<NamePath, std::vector<std::size_t>> byPath;
    std::map<std::pair<NodeId, std::string>, std::vector<std::size_t>> byRoleAndName;
    for (const auto user : document.Get(document.Root())->children)
    {
        if (document.Get(user)->tag != "User") continue;
        for (const auto role : document.Get(user)->children)
        {
            if (document.Get(role)->tag != "RoleBtn") continue;
            for (auto button : CollectVisibilityButtons(document, role))
            {
                const auto index = visibilityButtons_.size();
                const auto& names = button.namePath;
                if (std::none_of(names.begin(), names.end(), [](const std::string& name) { return name.empty(); }))
                {
                    byPath[names].push_back(index);
                    if (button.node != role) byRoleAndName[{role, names.back()}].push_back(index);
                }
                visibilityButtons_.push_back(std::move(button));
            }
        }
    }

    for (const auto groupId : userSkp_.Get(userSkp_.Root())->children)
    {
        const auto& group = *userSkp_.Get(groupId);
        if (group.tag != "userservice") continue;
        const int serviceId = ParseServiceId(group.Attribute("id"));
        if (serviceId < 0)
        {
            error = "UserSKP: service id must be a decimal integer in 0..INT_MAX: '"
                + group.Attribute("id") + "'.";
            return false;
        }
        auto& service = serviceVisibility_[serviceId];
        for (const auto role : group.children)
        {
            if (userSkp_.Get(role)->tag != "RoleBtn") continue;
            std::map<NodeId, std::size_t> resolved;
            for (const auto& source : CollectVisibilityButtons(userSkp_, role))
            {
                ServiceVisibilityIssue issue;
                issue.serviceId = serviceId;
                issue.sourceNode = source.node;
                issue.namePath = source.namePath;
                if (std::any_of(source.namePath.begin(), source.namePath.end(),
                                [](const std::string& name) { return name.empty(); }))
                {
                    issue.kind = VisibilityIssueKind::MissingName;
                    service.issues.push_back(std::move(issue));
                    continue;
                }

                NamePath names = source.namePath;
                if (source.parentButton != NoNode)
                {
                    const auto parent = resolved.find(source.parentButton);
                    if (parent == resolved.end())
                    {
                        service.issues.push_back(std::move(issue));
                        continue;
                    }
                    names = visibilityButtons_[parent->second].namePath;
                    names.push_back(source.namePath.back());
                }
                std::vector<std::size_t> candidates;
                const auto exact = byPath.find(names);
                if (exact != byPath.end()) candidates = exact->second;
                // Legacy UserSKP files can list a nested function directly under its role.
                if (candidates.empty() && source.namePath.size() == 2)
                {
                    const auto templateRole = visibilityButtons_[resolved.at(role)].node;
                    const auto fallback = byRoleAndName.find({templateRole, source.namePath.back()});
                    if (fallback != byRoleAndName.end()) candidates = fallback->second;
                }
                if (candidates.size() == 1)
                {
                    resolved.emplace(source.node, candidates.front());
                    service.matchedButtons.push_back(candidates.front());
                }
                else
                {
                    if (!candidates.empty()) issue.kind = VisibilityIssueKind::Ambiguous;
                    for (const auto index : candidates) issue.candidates.push_back(visibilityButtons_[index].node);
                    service.issues.push_back(std::move(issue));
                }
            }
        }
        auto& matches = service.matchedButtons;
        std::sort(matches.begin(), matches.end());
        matches.erase(std::unique(matches.begin(), matches.end()), matches.end());
    }
    return true;
}

bool SoftkeyMenu::ApplyServiceVisibility(const std::vector<int>& serviceIds,
                                         ServiceVisibilityDiagnostics* diagnostics)
{
    ServiceVisibilityDiagnostics result;
    if (userSkp_.Root() == NoNode)
    {
        result.error = "Load template.xml and UserSKP.xml together before applying service visibility.";
        if (diagnostics) *diagnostics = std::move(result);
        return false;
    }
    std::vector<char> visible(navigator_.Xml().Size(), 'X');
    std::set<int> seen;
    for (const int id : serviceIds)
    {
        if (!seen.insert(id).second) continue;
        const auto found = serviceVisibility_.find(id);
        if (found == serviceVisibility_.end())
        {
            result.missingServiceIds.push_back(id);
            continue;
        }
        for (const auto index : found->second.matchedButtons) visible[visibilityButtons_[index].node] = 'O';
        result.issues.insert(result.issues.end(), found->second.issues.begin(), found->second.issues.end());
    }
    const bool success = result.ok();
    if (diagnostics) *diagnostics = std::move(result);
    if (success) appliedVisibility_ = std::move(visible);
    return success;
}

std::string SoftkeyMenu::EffectiveVisibility(NodeId node) const
{
    return appliedVisibility_.empty() ? navigator_.Xml().Get(node)->Attribute("visible")
                                     : std::string(1, appliedVisibility_[node]);
}

bool SoftkeyMenu::ParseTargetPath(const std::string& text, std::vector<int>& path)
{
    path.clear();
    std::size_t start = 0;
    while (start < text.size())
    {
        const auto end = text.find('/', start);
        const int maximum = path.empty() ? (std::numeric_limits<int>::max)() : 49;
        const int pos = ParsePosition(text.substr(start, end - start), maximum);
        if (!pos) return false;
        path.push_back(pos);
        if (end == std::string::npos) return true;
        start = end + 1;
    }
    return false; // Empty path or trailing slash.
}

bool SoftkeyMenu::BuildNavigationIndex(std::string& error)
{
    pages_ = CollectPageLocations();
    pageIndices_.clear();
    if (pages_.size() > static_cast<std::size_t>((std::numeric_limits<int>::max)()))
    {
        error = "Too many menu pages.";
        return false;
    }
    for (std::size_t i = 0; i < pages_.size(); ++i)
        pageIndices_.emplace(pages_[i].path, static_cast<int>(i));

    const auto& document = navigator_.Xml();
    targetPages_.assign(document.Size(), NoNode);
    for (NodeId id = 0; id < document.Size(); ++id)
    {
        const auto& node = *document.Get(id);
        const auto target = node.Attribute("targetPath");
        if (target.empty()) continue;
        std::vector<int> path;
        const bool valid = node.tag == "FuncBtn" && ParseTargetPath(target, path);
        const auto page = valid ? pageIndices_.find(path) : pageIndices_.end();
        if (page == pageIndices_.end())
        {
            error = "Invalid targetPath '" + target + "' on '" + node.Label()
                + "': expected an unambiguous page path (role/func/...).";
            return false;
        }
        targetPages_[id] = pages_[static_cast<std::size_t>(page->second)].parent;
    }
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
        if (node->tag != "RoleBtn" || !parent || parent->tag != "User"
            || ParsePosition(node->Attribute("pos"), (std::numeric_limits<int>::max)()) != rolePos)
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
        if (node->tag != "FuncBtn" || ParsePosition(node->Attribute("pos"), 49) != funcPos)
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

int SoftkeyMenu::GetCurPos() const
{
    const auto* role = navigator_.Xml().Get(navigator_.View().currentRole);
    return role ? ParsePosition(role->Attribute("pos"), (std::numeric_limits<int>::max)()) : 0;
}

NavigateResult SoftkeyMenu::NavigateTo(int funcPos)
{
    NavigateResult result = NavigateResult::Invalid;
    const NodeId target = FindFunction(navigator_.View().currentParent, funcPos);
    if (target != NoNode)
    {
        // Inspect the destination before selecting/entering it, so a back button
        // with children still goes UP and a failed back leaves the state untouched.
        if (IsTrue(navigator_.Xml().Get(target)->Attribute("backBtn")))
            result = NavigateBack() ? NavigateResult::Back : NavigateResult::Invalid;
        else if (targetPages_[target] != NoNode)
        {
            // Load-time validation guarantees a real, unambiguous page. Do not
            // follow the destination's own link: links never recurse/create pages.
            const NodeId page = targetPages_[target];
            navigator_.SelectNode(page);
            if (navigator_.Xml().Get(page)->tag == "FuncBtn") navigator_.EnterSelected();
            result = NavigateResult::Entered;
        }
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

FuncBtnInfo SoftkeyMenu::MakeFuncBtnInfo(NodeId id, int rolePos, std::size_t depth,
                                       NodeId selected, bool duplicatePos) const
{
    const auto& document = navigator_.Xml();
    const auto& node = *document.Get(id);
    FuncBtnInfo info;
    info.rolePos = rolePos;
    info.pos = ParsePosition(node.Attribute("pos"), 49);
    info.row = (info.pos - 1) / 7;
    info.column = (info.pos - 1) % 7;
    info.depth = depth;
    info.name = node.Label();
    info.cmdId = node.Attribute("cmdId");
    info.visible = EffectiveVisibility(id);
    info.popupBtn = node.Attribute("popupBtn");
    info.pwrCtl = node.Attribute("pwrCtl");
    info.sliderBtn = node.Attribute("sliderBtn");
    info.switchBtn = node.Attribute("switchBtn");
    info.pressed = node.Attribute("pressed");
    info.backBtn = node.Attribute("backBtn");
    info.targetPath = node.Attribute("targetPath");
    info.attributes = node.attributes;
    if (!appliedVisibility_.empty()) info.attributes["visible"] = info.visible;
    info.selected = id == selected;
    info.hasChildren = HasFunctionChildren(id);
    info.duplicatePos = duplicatePos;
    return info;
}

std::vector<FuncBtnInfo> SoftkeyMenu::GetCurDepthFuncBtnInfo() const
{
    const auto view = navigator_.View();
    const auto* role = navigator_.Xml().Get(view.currentRole);
    std::vector<FuncBtnInfo> result;
    if (!role) return result;
    const int rolePos = ParsePosition(role->Attribute("pos"), (std::numeric_limits<int>::max)());
    // Slot order is numeric pos order; duplicates retain their XML order.
    for (const auto& slot : view.functions)
    {
        for (const auto& item : slot.items)
        {
            result.push_back(MakeFuncBtnInfo(item.node, rolePos,
                view.breadcrumb.empty() ? 0 : view.breadcrumb.size() - 1,
                view.selected, slot.items.size() > 1));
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

bool SoftkeyMenu::GetFuncBtnInfoByPath(const std::vector<int>& path, FuncBtnInfo& info) const
{
    if (path.size() < 2) return false;
    NodeId target = FindRole(path.front());
    if (target == NoNode) return false;
    for (std::size_t i = 1; i < path.size(); ++i)
    {
        target = FindFunction(target, path[i]);
        if (target == NoNode) return false;
    }
    info = MakeFuncBtnInfo(target, path.front(), path.size() - 2,
                           navigator_.View().selected, false);
    return true;
}

std::vector<RoleBtnInfo> SoftkeyMenu::GetRoleBtnInfo() const
{
    const auto& document = navigator_.Xml();
    const NodeId currentRole = navigator_.View().currentRole;
    std::vector<RoleBtnInfo> result;
    std::map<int, std::size_t> counts;
    for (NodeId id = 0; id < document.Size(); ++id)
    {
        const auto& node = *document.Get(id);
        const auto* parent = document.Get(node.parent);
        if (node.tag != "RoleBtn" || !parent || parent->tag != "User") continue;
        const int pos = ParsePosition(node.Attribute("pos"), (std::numeric_limits<int>::max)());
        if (!pos) continue;
        RoleBtnInfo info;
        info.pos = pos;
        info.name = node.Label();
        info.cmdId = node.Attribute("cmdId");
        info.visible = EffectiveVisibility(id);
        info.popupBtn = node.Attribute("popupBtn");
        info.pwrCtl = node.Attribute("pwrCtl");
        info.sliderBtn = node.Attribute("sliderBtn");
        info.switchBtn = node.Attribute("switchBtn");
        info.pressed = node.Attribute("pressed");
        info.backBtn = node.Attribute("backBtn");
        info.attributes = node.attributes;
        if (!appliedVisibility_.empty()) info.attributes["visible"] = info.visible;
        info.selected = id == currentRole;
        for (const auto child : node.children)
            if (document.Get(child)->tag == "FuncBtn") { info.hasChildren = true; break; }
        ++counts[pos];
        result.push_back(std::move(info));
    }
    for (auto& role : result) role.duplicatePos = counts[role.pos] > 1;
    std::stable_sort(result.begin(), result.end(), [](const RoleBtnInfo& a, const RoleBtnInfo& b)
    {
        return a.pos < b.pos;
    });
    return result;
}

bool SoftkeyMenu::GetRoleBtnInfo(int rolePos, RoleBtnInfo& info) const
{
    if (rolePos < 1) return false;
    for (auto& role : GetRoleBtnInfo())
    {
        if (role.pos != rolePos) continue;
        if (role.duplicatePos) return false;
        info = std::move(role);
        return true;
    }
    return false;
}

std::vector<int> SoftkeyMenu::GetCurPath() const
{
    const auto view = navigator_.View();
    std::vector<int> path;
    path.reserve(view.breadcrumb.size());
    for (const auto id : view.breadcrumb)
    {
        const auto& node = *navigator_.Xml().Get(id);
        const int maximum = id == view.currentRole ? (std::numeric_limits<int>::max)() : 49;
        path.push_back(ParsePosition(node.Attribute("pos"), maximum));
    }
    return path;
}

int SoftkeyMenu::GetCurDepth() const
{
    const auto view = navigator_.View();
    return view.breadcrumb.empty() ? -1 : static_cast<int>(view.breadcrumb.size() - 1);
}

SoftkeyMenu::FunctionSlots SoftkeyMenu::GetFunctionSlots(NodeId parent) const
{
    FunctionSlots slots;
    const auto& document = navigator_.Xml();
    const auto* element = document.Get(parent);
    if (!element) return slots;
    for (const auto id : element->children)
    {
        const auto& node = *document.Get(id);
        if (node.tag != "FuncBtn") continue;
        const int pos = ParsePosition(node.Attribute("pos"), 49);
        if (pos) slots[static_cast<std::size_t>(pos - 1)].push_back(id);
    }
    return slots;
}

bool SoftkeyMenu::HasFunctionChildren(NodeId parent) const
{
    const auto& document = navigator_.Xml();
    const auto* node = document.Get(parent);
    if (!node) return false;
    for (const auto id : node->children)
        if (document.Get(id)->tag == "FuncBtn") return true;
    return false;
}

std::vector<SoftkeyMenu::PageLocation> SoftkeyMenu::CollectPageLocations() const
{
    const auto& document = navigator_.Xml();
    std::map<int, NodeId> roles;
    for (NodeId id = 0; id < document.Size(); ++id)
    {
        const auto& node = *document.Get(id);
        const auto* parent = document.Get(node.parent);
        if (node.tag != "RoleBtn" || !parent || parent->tag != "User") continue;
        const int pos = ParsePosition(node.Attribute("pos"), (std::numeric_limits<int>::max)());
        if (!pos) continue;
        const auto inserted = roles.emplace(pos, id);
        if (!inserted.second) inserted.first->second = NoNode; // Ambiguous globally.
    }

    std::vector<PageLocation> pending;
    // Reverse insertion into a LIFO stack produces ascending, depth-first order.
    for (auto role = roles.rbegin(); role != roles.rend(); ++role)
        if (role->second != NoNode) pending.push_back({role->second, {role->first}});

    std::vector<PageLocation> pages;
    while (!pending.empty())
    {
        auto page = std::move(pending.back());
        pending.pop_back();
        const auto slots = GetFunctionSlots(page.parent);
        for (std::size_t i = slots.size(); i > 0; --i)
        {
            const auto& slot = slots[i - 1];
            if (slot.size() != 1) continue;
            const NodeId id = slot.front();
            if (IsTrue(document.Get(id)->Attribute("backBtn")) || !HasFunctionChildren(id)) continue;
            auto path = page.path;
            path.push_back(static_cast<int>(i));
            pending.push_back({id, std::move(path)});
        }
        pages.push_back(std::move(page));
    }
    return pages;
}

std::vector<MenuPageInfo> SoftkeyMenu::GetAllPageInfo() const
{
    const NodeId selected = navigator_.View().selected;
    std::vector<MenuPageInfo> pages;
    pages.reserve(pages_.size());
    for (const auto& location : pages_)
    {
        MenuPageInfo page;
        page.path = location.path;
        page.depth = page.path.size() - 1;
        const auto slots = GetFunctionSlots(location.parent);
        for (const auto& slot : slots)
            for (const auto id : slot)
                page.buttons.push_back(MakeFuncBtnInfo(id, page.path.front(), page.depth,
                                                       selected, slot.size() > 1));
        pages.push_back(std::move(page));
    }
    return pages;
}

std::size_t SoftkeyMenu::GetPageCount() const
{
    return pages_.size();
}

int SoftkeyMenu::FindPageIndex(const std::vector<int>& path) const
{
    if (path.empty() || path.front() < 1) return -1;
    for (std::size_t i = 1; i < path.size(); ++i)
        if (path[i] < 1 || path[i] > 49) return -1;

    const auto page = pageIndices_.find(path);
    return page == pageIndices_.end() ? -1 : page->second;
}

std::size_t SoftkeyMenu::ConsoleCharWidth(unsigned int c)
{
    // Console columns, not UTF-16 code units. Korean/CJK/fullwidth glyphs use two.
    if ((c >= 0x0300 && c <= 0x036f) || (c >= 0x1ab0 && c <= 0x1aff)
        || (c >= 0x1dc0 && c <= 0x1dff) || (c >= 0x20d0 && c <= 0x20ff)
        || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xfe20 && c <= 0xfe2f)
        || c == 0x200d || (c >= 0xe0100 && c <= 0xe01ef)) return 0;
    if ((c >= 0x1100 && c <= 0x115f) || c == 0x2329 || c == 0x232a
        || (c >= 0x2e80 && c <= 0xa4cf && c != 0x303f)
        || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff)
        || (c >= 0xfe10 && c <= 0xfe19) || (c >= 0xfe30 && c <= 0xfe6f)
        || (c >= 0xff01 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6)
        || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd)) return 2;
    return 1;
}

void SoftkeyMenu::PrintCurDepthButtons() const
{
    const auto view = navigator_.View();
    if (view.currentRole == NoNode)
    {
        std::printf("No role selected. Call SetCurPos(rolePos).\n");
        return;
    }
    std::printf("Path: ");
    for (std::size_t i = 0; i < view.breadcrumb.size(); ++i)
    {
        if (i) std::printf(" > ");
        std::printf("%s", navigator_.Xml().Get(view.breadcrumb[i])->Label().c_str());
    }
    std::printf("\nDepth: %zu\n", view.breadcrumb.size() - 1);
    const auto buttons = GetCurDepthFuncBtnInfo();
    if (buttons.empty()) std::printf("(No displayable function buttons)\n");
    constexpr std::size_t cellWidth = 12; // 106 console columns including borders.
    std::array<std::vector<std::string>, 49> cells;
    for (std::size_t i = 0; i < cells.size(); ++i)
        cells[i] = WrapConsoleText("pos=" + std::to_string(i + 1), cellWidth);
    for (const auto& button : buttons)
    {
        auto& cell = cells[static_cast<std::size_t>(button.pos - 1)];
        std::string label = button.selected ? "* " : "";
        if (IsTrue(button.backBtn)) label += "< ";
        else if (button.hasChildren) label += "> ";
        if (button.duplicatePos) label += "! ";
        label += button.name;
        label += "\ncmd=" + button.cmdId + " v=" + button.visible;
        if (!button.backBtn.empty()) label += "\nback=" + button.backBtn;
        if (!button.targetPath.empty()) label += "\nto=" + button.targetPath;
        if (cell.size() > 1) cell.push_back(std::string(cellWidth, '-'));
        const auto lines = WrapConsoleText(label, cellWidth);
        cell.insert(cell.end(), lines.begin(), lines.end());
    }
    std::string border = "+";
    for (int column = 0; column < 7; ++column)
        border += std::string(cellWidth + 2, '-') + "+";
    std::printf("* selected | > submenu | < back | ! duplicate pos (navigation disabled)\n%s\n", border.c_str());
    for (std::size_t row = 0; row < 7; ++row)
    {
        std::size_t height = 2; // Keep a blank name line even for an empty row.
        for (std::size_t column = 0; column < 7; ++column)
            height = (std::max)(height, cells[row * 7 + column].size());
        for (std::size_t line = 0; line < height; ++line)
        {
            std::printf("|");
            for (std::size_t column = 0; column < 7; ++column)
            {
                const auto& cell = cells[row * 7 + column];
                const auto text = line < cell.size() ? cell[line] : std::string(cellWidth, ' ');
                std::printf(" %s |", text.c_str());
            }
            std::printf("\n");
        }
        std::printf("%s\n", border.c_str());
    }
    // The legacy view also reports 14-slot role placement warnings. This API
    // selects roles by XML pos without a 14-role display limit, so report only
    // the currently displayed parent's function placement problems here.
    for (const auto& issue : view.issues)
    {
        const auto* node = navigator_.Xml().Get(issue.node);
        if (node && node->tag == "FuncBtn" && node->parent == view.currentParent)
            std::printf("Warning: %s: %s\n", node->Label().c_str(), issue.message.c_str());
    }
}
}
