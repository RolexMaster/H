#include "SoftkeyNavigator.h"
#include <iostream>
#include <stdexcept>
#include <utility>

using namespace softkey;

void Check(bool value, const char* message)
{
    if (!value) throw std::runtime_error(message);
}

int main()
{
    try
    {
        Document document;
        const auto root = document.AddElement(NoNode, L"Service");
        const auto user = document.AddElement(root, L"User");
        const auto role = document.AddElement(user, L"RoleBtn", {{L"name", L"기본"}, {L"pos", L"1"}});
        const auto secondRole = document.AddElement(user, L"RoleBtn", {{L"name", L"보조"}, {L"pos", L"14"}});
        const auto menu = document.AddElement(role, L"FuncBtn", {{L"name", L"문서관리"}, {L"pos", L"1"}});
        const auto leaf = document.AddElement(role, L"FuncBtn", {{L"name", L"설정"}, {L"pos", L"49"}, {L"visible", L"X"}});
        const auto subMenu = document.AddElement(menu, L"FuncBtn", {{L"name", L"최근 문서"}, {L"pos", L"2"}});
        const auto deepLeaf = document.AddElement(subMenu, L"FuncBtn", {{L"name", L"설정"}, {L"pos", L"00049"}, {L"cmdId", L"123"}});
        const auto duplicate = document.AddElement(role, L"FuncBtn", {{L"name", L"같은 위치"}, {L"pos", L"1"}});
        for (const auto pos : {L"", L"0", L"50", L"-1", L"1.5", L"+1", L" 1", L"999999999999999999999999"})
            document.AddElement(role, L"FuncBtn", {{L"pos", pos}});
        document.AddElement(role, L"Other", {{L"pos", L"3"}});
        const auto otherLeaf = document.AddElement(secondRole, L"FuncBtn", {{L"name", L"설정"}, {L"pos", L"1"}});

        Navigator navigator(std::move(document));
        auto view = navigator.View();
        Check(view.roles[0].items.front().node == role, "First role position");
        Check(view.roles[13].row == 6 && view.roles[13].column == 1, "Role grid is 7 rows by 2 columns");
        Check(view.currentParent == NoNode && view.functions[0].items.empty(), "No implicit initial role");
        Check(!navigator.GoUp() && !navigator.EnterSelected(), "Navigation without selection");
        Check(!navigator.SelectNode(user) && !navigator.SelectNode(NoNode), "Reject wrappers and invalid IDs");

        Check(navigator.SelectNode(role), "Select role");
        view = navigator.View();
        Check(view.functions[0].items.size() == 2, "Duplicate positions do not overwrite buttons");
        Check(view.functions[0].items[0].node == menu && view.functions[0].items[1].node == duplicate, "Duplicate order follows XML");
        Check(view.functions[48].items.front().node == leaf, "Last function position");
        Check(view.functions[48].row == 6 && view.functions[48].column == 6, "Function grid is 7 by 7");
        Check(view.functions[1].items.empty() && view.functions[2].items.empty(), "Only direct FuncBtn children are shown");
        Check(view.issues.size() == 9, "Invalid positions and duplicate placement are reported");
        Check(view.breadcrumb == std::vector<NodeId>{role}, "Path starts at role, without wrappers");
        Check(!view.canGoUp, "Cannot go above role");
        Check(navigator.ActivateFunction(otherLeaf) == Activation::Invalid, "Cannot activate another role's function");

        Check(navigator.SelectNode(menu), "Select submenu without entering");
        Check(navigator.View().currentParent == role && navigator.View().canEnterSelected, "Separate selection/down mode");
        Check(navigator.EnterSelected(), "Enter selected submenu");
        Check(!navigator.EnterSelected(), "Repeated down does not reenter current parent");
        Check(navigator.View().functions[1].items.front().node == subMenu, "Submenu page");
        Check(navigator.ActivateFunction(subMenu) == Activation::Entered, "Click opens nested submenu");
        Check(navigator.View().breadcrumb == std::vector<NodeId>({role, menu, subMenu}), "Nested breadcrumb");
        Check(navigator.ActivateFunction(deepLeaf) == Activation::Leaf, "Leaf selection is reported");
        Check(navigator.View().currentParent == subMenu, "Leaf keeps current page");
        Check(navigator.Xml().Get(deepLeaf)->Attribute(L"cmdId") == L"123", "Attributes are available to caller");
        Check(navigator.GoUp(), "Up one level");
        Check(navigator.View().currentParent == menu && navigator.View().selected == subMenu, "Up selects the submenu just left");
        Check(navigator.GoUp() && !navigator.GoUp(), "Up stops at role");
        Check(navigator.SelectNode(deepLeaf), "External tree selection can reveal deep button");
        Check(navigator.View().currentRole == role && navigator.View().currentParent == subMenu, "External selection synchronizes panel");
        Check(navigator.SelectNode(secondRole), "Switch role");
        Check(navigator.View().functions[0].items.front().node == otherLeaf, "Switch clears previous menu context");
        Check(navigator.ActivateFunction(deepLeaf) == Activation::Invalid, "Reject stale previous-page activation");
        navigator.Reset(Document{});
        Check(navigator.View().currentRole == NoNode && navigator.View().roles[0].items.empty(), "Reload clears selection");
        Check(!navigator.SelectNode(role), "Old ID does not select in an empty reloaded document");
        std::cout << "PASS: hierarchy navigation, role switching, grids, duplicate/invalid positions, leaf selection, tree synchronization and reset\n";
        return 0;
    }
    catch (const std::exception& error)
    {
        std::cerr << "FAIL: " << error.what() << '\n';
        return 1;
    }
}
