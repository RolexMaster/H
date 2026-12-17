#include "SoftkeyMenu.h"
#include <algorithm>
#include <cassert>
#include <cstdio>
#include <fstream>

using namespace softkey;

static void Write(const char* name, const char* contents)
{
    std::ofstream stream(name, std::ios::binary);
    stream << contents;
    assert(stream.good());
}

static std::string Visible(const SoftkeyMenu& menu, const std::vector<int>& path)
{
    if (path.size() == 1)
    {
        RoleBtnInfo info;
        assert(menu.GetRoleBtnInfo(path.front(), info));
        assert(info.attributes.at("visible") == info.visible);
        return info.visible;
    }
    FuncBtnInfo info;
    assert(menu.GetFuncBtnInfoByPath(path, info));
    assert(info.attributes.at("visible") == info.visible);
    return info.visible;
}

using Snapshot = std::map<std::vector<int>, std::vector<Attributes>>;
static Snapshot Capture(const SoftkeyMenu& menu)
{
    Snapshot result;
    for (const auto& role : menu.GetRoleBtnInfo())
        result[{role.pos}].push_back(role.attributes);
    for (const auto& page : menu.GetAllPageInfo())
        for (const auto& button : page.buttons)
        {
            auto path = page.path;
            path.push_back(button.pos);
            const auto attribute = button.attributes.find("visible");
            assert(attribute == button.attributes.end() ? button.visible.empty() : attribute->second == button.visible);
            result[path].push_back(button.attributes);
        }
    return result;
}

static void AssertAllOff(const SoftkeyMenu& menu)
{
    for (const auto& entry : Capture(menu))
        for (const auto& attributes : entry.second) assert(attributes.at("visible") == "X");
}

int main()
{
    // Run in a temporary working directory: these fixtures are created in cwd.
    Write("template.xml", R"xml(<Service><User>
      <RoleBtn name="Documents" pos="1" visible="X">
        <FuncBtn name="File" pos="1" visible="X" cmdId="9" custom="retained">
          <FuncBtn name="Open" pos="1" visible="X"/>
          <FuncBtn name="Save" pos="2" visible="O"/>
          <FuncBtn name="Deep" pos="3"><FuncBtn name="End" pos="1"/></FuncBtn>
          <FuncBtn name="Back" pos="48" backBtn="O"/>
          <FuncBtn name="Link" pos="49" targetPath="2"/>
        </FuncBtn>
        <FuncBtn name="Tools" pos="2"><FuncBtn name="Open" pos="1"/></FuncBtn>
        <FuncBtn name="Unique" pos="3"><FuncBtn name="Child" pos="1"/></FuncBtn>
        <FuncBtn name="Wrapped" pos="4"><Group><FuncBtn name="Inner" pos="1"/></Group></FuncBtn>
        <FuncBtn name="Repeated" pos="5"/><FuncBtn name="Repeated" pos="6"/>
        <FuncBtn name="DuplicateA" pos="7"/><FuncBtn name="DuplicateB" pos="7"/>
      </RoleBtn>
      <RoleBtn name="Other" pos="2"><FuncBtn name="OnlyOther" pos="1"/></RoleBtn>
      <RoleBtn name="SameRole" pos="3"/><RoleBtn name="SameRole" pos="4"/>
    </User></Service>)xml");
    Write("users.xml", R"xml(<Service>
      <userservice id="10"><RoleBtn name="Documents">
        <FuncBtn name="File"><FuncBtn name="Open"/></FuncBtn></RoleBtn></userservice>
      <userservice id="20"><RoleBtn name="Documents">
        <FuncBtn name="Save"/><FuncBtn name="Unique"><FuncBtn name="Child"/></FuncBtn>
        <FuncBtn name="Deep"><FuncBtn name="End"/></FuncBtn>
      </RoleBtn></userservice>
      <userservice id="20"><RoleBtn name="Documents"><FuncBtn name="Wrapped"><Group><FuncBtn name="Inner"/></Group></FuncBtn></RoleBtn></userservice>
      <userservice id="007"><RoleBtn name="Other"/></userservice>
      <userservice id="7"><RoleBtn name="Documents"><FuncBtn name="File"><FuncBtn name="Open"/></FuncBtn></RoleBtn></userservice>
      <userservice id="90"><RoleBtn name="Documents">
        <FuncBtn name="Open"/><FuncBtn name="Repeated"/><FuncBtn name="OnlyOther"/>
        <FuncBtn name="Missing"/><FuncBtn/><FuncBtn name="file"/>
        <FuncBtn name="Unique " />
      </RoleBtn><RoleBtn name="SameRole"><FuncBtn name="Child"/></RoleBtn></userservice>
      <userservice id="40"><RoleBtn name="Documents"><FuncBtn name="Child"/></RoleBtn></userservice>
      <userservice id="60"><RoleBtn name="Documents"><FuncBtn name="DuplicateA"/></RoleBtn></userservice>
      <userservice id="50"/><userservice id="0"/><userservice id="2147483647"/>
    </Service>)xml");
    SoftkeyMenu menu;
    ServiceVisibilityDiagnostics diagnostics;
    assert(!menu.ApplyServiceVisibility({10}, &diagnostics) && !diagnostics.error.empty());
    assert(menu.LoadXml("template.xml", "users.xml"));
    const auto original = Capture(menu);
    const auto pages = menu.GetAllPageInfo();
    assert(Visible(menu, {1,1,2}) == "O");
    assert(!menu.ApplyServiceVisibility({10, 90}) && Capture(menu) == original);
    assert(menu.ApplyServiceVisibility({}, &diagnostics) && diagnostics.ok());
    AssertAllOff(menu);

    assert(menu.ApplyServiceVisibility({10, 10}));
    assert(Visible(menu, {1}) == "O" && Visible(menu, {2}) == "X");
    assert(Visible(menu, {1,1}) == "O" && Visible(menu, {1,1,1}) == "O");
    assert(Visible(menu, {1,1,2}) == "X");
    assert(Visible(menu, {1,2,1}) == "X" && Visible(menu, {1,3,1}) == "X");
    const auto ten = Capture(menu);
    assert(menu.ApplyServiceVisibility({10, 20}));
    assert(Visible(menu, {1,1,1}) == "O" && Visible(menu, {1,1,2}) == "O");
    assert(menu.ApplyServiceVisibility({20}));
    assert(Visible(menu, {1,1,1}) == "X" && Visible(menu, {1,1,2}) == "O");
    assert(Visible(menu, {1,1}) == "X"); // Omitted ancestors remain X.
    assert(Visible(menu, {1,3,1}) == "O" && Visible(menu, {1,1,3,1}) == "O");
    assert(menu.ApplyServiceVisibility({40}));
    assert(Visible(menu, {1,3,1}) == "O" && Visible(menu, {1,3}) == "X");
    assert(menu.ApplyServiceVisibility({7, 7}));
    assert(Visible(menu, {2}) == "O" && Visible(menu, {1,1,1}) == "O");
    assert(menu.ApplyServiceVisibility({0, 2147483647}));
    AssertAllOff(menu);
    assert(menu.ApplyServiceVisibility({50}));
    AssertAllOff(menu);

    assert(menu.ApplyServiceVisibility({20}));
    const auto twenty = Capture(menu);
    assert(!menu.ApplyServiceVisibility({404, 404, -1, 8, 10}, &diagnostics));
    assert((diagnostics.missingServiceIds == std::vector<int>{404, -1, 8}));
    assert(diagnostics.error.empty() && diagnostics.issues.empty());
    assert(Capture(menu) == twenty); // Never apply the valid subset of a failed call.
    assert(!menu.ApplyServiceVisibility({10, 90, 90}, &diagnostics));
    assert(diagnostics.missingServiceIds.empty() && diagnostics.issues.size() == 9);
    assert(diagnostics.issues[0].kind == VisibilityIssueKind::Ambiguous && diagnostics.issues[0].candidates.size() == 2);
    assert(diagnostics.issues[1].kind == VisibilityIssueKind::Ambiguous);
    assert(diagnostics.issues[2].kind == VisibilityIssueKind::NoMatch);
    assert(diagnostics.issues[4].kind == VisibilityIssueKind::MissingName);
    for (const auto& issue : diagnostics.issues) assert(issue.serviceId == 90 && issue.sourceNode != NoNode);
    assert(Capture(menu) == twenty);

    assert(menu.ApplyServiceVisibility({60}, &diagnostics) && diagnostics.ok());
    const auto duplicates = Capture(menu).at({1,7});
    assert(duplicates.size() == 2 && duplicates[0].at("visible") == "O" && duplicates[1].at("visible") == "X");
    FuncBtnInfo unchanged;
    unchanged.name = "sentinel";
    assert(!menu.GetFuncBtnInfoByPath({1,7}, unchanged) && unchanged.name == "sentinel");

    assert(menu.SetCurPos(1) && menu.NavigateTo(1) == NavigateResult::Entered);
    assert(menu.NavigateTo(1) == NavigateResult::Leaf);
    const auto cur = menu.GetCurPath();
    assert(menu.ApplyServiceVisibility({10}));
    assert(Capture(menu) == ten && menu.GetCurPath() == cur && menu.GetCurDepth() == 1);
    FuncBtnInfo open, save, file;
    assert(menu.GetCurDepthFuncBtnInfo(1, open) && open.selected && open.visible == "O");
    assert(menu.GetCurDepthFuncBtnInfo(2, save) && save.visible == "X");
    assert(menu.GetFuncBtnInfoByPath({1,1}, file) && file.cmdId == "9" && file.attributes.at("custom") == "retained");
    for (const auto& button : menu.GetCurDepthFuncBtnInfo())
    {
        auto path = cur;
        path.push_back(button.pos);
        assert(button.visible == Visible(menu, path) && button.attributes.at("visible") == button.visible);
    }
    assert(menu.GetPageCount() == pages.size());
    for (std::size_t i = 0; i < pages.size(); ++i) assert(menu.FindPageIndex(pages[i].path) == static_cast<int>(i));
    assert(menu.ApplyServiceVisibility({20}));
    assert(open.visible == "O" && save.visible == "X"); // Previously returned values stay independent.
    assert(menu.GetCurDepthFuncBtnInfo(1, open) && open.selected && open.visible == "X");
    assert(menu.GetCurDepthFuncBtnInfo(2, save) && save.visible == "O");
    assert(menu.GetCurPath() == cur);
    SoftkeyMenu copy = menu;
    assert(copy.ApplyServiceVisibility({10}) && Capture(menu) == twenty);
    assert(menu.NavigateTo(48) == NavigateResult::Back && menu.GetCurDepth() == 0);
    assert(menu.NavigateTo(1) == NavigateResult::Entered);
    assert(menu.NavigateTo(49) == NavigateResult::Entered && menu.GetCurPos() == 2);
    assert(menu.SetCurPos(1) && menu.NavigateTo(1) == NavigateResult::Entered);
    assert(menu.ApplyServiceVisibility({10}));

    Write("broken.xml", "<Service>");
    assert(!menu.LoadXml("template.xml", "broken.xml"));
    assert(menu.GetCurPath() == cur && Capture(menu) == ten);
    for (const std::string invalid : {"", "bad", "-1", "+1", "2147483648", "10x", " 10"})
    {
        const std::string xml = "<Service><userservice id='" + invalid + "'/></Service>";
        Write("invalid-id.xml", xml.c_str());
        assert(!menu.LoadXml("template.xml", "invalid-id.xml"));
        assert(menu.GetCurPath() == cur && Capture(menu) == ten);
    }
    Write("new.xml", "<Service><userservice id='30'><RoleBtn name='Other'/></userservice></Service>");
    assert(menu.LoadXml("template.xml", "new.xml"));
    assert(menu.GetCurPos() == 0 && Capture(menu) == original);
    assert(!menu.ApplyServiceVisibility({10}) && Capture(menu) == original);
    assert(menu.ApplyServiceVisibility({30}) && Visible(menu, {2}) == "O" && Visible(menu, {1}) == "X");
    char single[] = "template.xml";
    assert(menu.LoadXml(single));
    assert(Capture(menu) == original);
    assert(!menu.ApplyServiceVisibility({30}, &diagnostics) && !diagnostics.error.empty());
    assert(Capture(menu) == original);
    Write("none.xml", "<Service/>");
    assert(menu.LoadXml("template.xml", "none.xml"));
    assert(menu.ApplyServiceVisibility({}));
    AssertAllOff(menu);
    assert(!menu.ApplyServiceVisibility({10}));
    AssertAllOff(menu);
    assert(menu.LoadXml("template.xml", "users.xml") && Capture(menu) == original);
    std::puts("PASS: applied O/X across getters, attributes, integer IDs, atomic failures, snapshots, navigation and reload.");
}
