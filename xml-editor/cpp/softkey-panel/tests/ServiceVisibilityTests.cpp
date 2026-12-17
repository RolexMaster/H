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

static std::string Visible(const VisibilityPreview& preview, std::initializer_list<const char*> path)
{
    std::vector<std::string> names(path.begin(), path.end());
    const auto found = std::find_if(preview.buttons.begin(), preview.buttons.end(),
        [&](const ServiceButtonVisibility& button) { return button.namePath == names; });
    assert(found != preview.buttons.end());
    return found->visible;
}

int main()
{
    // Run in a temporary working directory: these fixtures are created in cwd.
    Write("template.xml", R"xml(<Service><User>
      <RoleBtn name="Documents" pos="1" visible="X">
        <FuncBtn name="File" pos="1" visible="X">
          <FuncBtn name="Open" pos="1" visible="X"/>
          <FuncBtn name="Save" pos="2" visible="O"/>
          <FuncBtn name="Deep" pos="3"><FuncBtn name="End" pos="1"/></FuncBtn>
        </FuncBtn>
        <FuncBtn name="Tools" pos="2"><FuncBtn name="Open" pos="1"/></FuncBtn>
        <FuncBtn name="Unique" pos="3"><FuncBtn name="Child" pos="1"/></FuncBtn>
        <FuncBtn name="Wrapped" pos="4"><Group><FuncBtn name="Inner" pos="1"/></Group></FuncBtn>
        <FuncBtn name="Repeated" pos="5"/><FuncBtn name="Repeated" pos="6"/>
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
      <userservice id="50"/><userservice id="0"/><userservice id="2147483647"/>
    </Service>)xml");
    SoftkeyMenu menu;
    assert(!menu.BuildServiceVisibilityPreview({10}).ok());
    assert(menu.LoadXml("template.xml", "users.xml"));
    const auto allOff = menu.BuildServiceVisibilityPreview({});
    assert(allOff.ok() && !allOff.buttons.empty());
    for (const auto& button : allOff.buttons) assert(button.visible == "X");

    const auto ten = menu.BuildServiceVisibilityPreview({10, 10});
    assert(ten.ok());
    assert(Visible(ten, {"Documents", "File", "Open"}) == "O");
    assert(Visible(ten, {"Documents", "File", "Save"}) == "X");
    assert(Visible(ten, {"Documents", "Tools", "Open"}) == "X");
    assert(Visible(ten, {"Documents", "Unique", "Child"}) == "X");
    const auto both = menu.BuildServiceVisibilityPreview({10, 20});
    assert(both.ok() && Visible(both, {"Documents", "File", "Save"}) == "O");
    assert(Visible(both, {"Documents", "Wrapped", "Inner"}) == "O");
    const auto twenty = menu.BuildServiceVisibilityPreview({20});
    assert(twenty.ok() && Visible(twenty, {"Documents", "File", "Open"}) == "X");
    assert(Visible(twenty, {"Documents", "File"}) == "X");
    assert(Visible(twenty, {"Documents", "Unique", "Child"}) == "O");
    assert(Visible(twenty, {"Documents", "File", "Deep", "End"}) == "O");
    for (const auto& button : twenty.buttons)
        if (button.namePath == std::vector<std::string>{"Documents", "File", "Deep", "End"})
        {
            assert((button.path == std::vector<int>{1,1,3,1}));
            assert(button.node != NoNode && button.parentButton != NoNode);
        }
    const auto detached = menu.BuildServiceVisibilityPreview({40});
    assert(detached.ok() && Visible(detached, {"Documents", "Unique", "Child"}) == "O");
    assert(Visible(detached, {"Documents", "Unique"}) == "X");
    const auto seven = menu.BuildServiceVisibilityPreview({7, 7});
    assert(seven.ok() && Visible(seven, {"Other"}) == "O");
    assert(Visible(seven, {"Documents", "File", "Open"}) == "O");
    assert(menu.BuildServiceVisibilityPreview({0, 2147483647}).ok());
    const auto missing = menu.BuildServiceVisibilityPreview({404, 404, -1, 8, 10});
    assert((missing.missingServiceIds == std::vector<int>{404, -1, 8}));
    assert(Visible(missing, {"Documents", "File", "Open"}) == "O");
    assert(!missing.ok() && missing.error.empty());
    assert(menu.BuildServiceVisibilityPreview({50}).ok());

    const auto bad = menu.BuildServiceVisibilityPreview({90, 90});
    assert(!bad.ok() && bad.issues.size() == 9);
    assert(bad.issues[0].kind == VisibilityIssueKind::Ambiguous && bad.issues[0].candidates.size() == 2);
    assert(bad.issues[1].kind == VisibilityIssueKind::Ambiguous);
    assert(bad.issues[2].kind == VisibilityIssueKind::NoMatch);
    assert(bad.issues[4].kind == VisibilityIssueKind::MissingName);
    for (const auto& issue : bad.issues) assert(issue.serviceId == 90 && issue.sourceNode != NoNode);
    for (const auto& button : bad.buttons)
        if (button.tag == "FuncBtn") assert(button.visible == "X");
    assert(menu.SetCurPos(1) && menu.NavigateTo(1) == NavigateResult::Entered);
    const auto cur = menu.GetCurPath();
    auto changed = menu.BuildServiceVisibilityPreview({10});
    changed.buttons.clear();
    assert(menu.GetCurPath() == cur);
    FuncBtnInfo saved;
    assert(menu.GetFuncBtnInfoByPath({1,1,2}, saved) && saved.visible == "O");
    assert(menu.BuildServiceVisibilityPreview({10}).buttons.size() == allOff.buttons.size());

    Write("broken.xml", "<Service>");
    assert(!menu.LoadXml("template.xml", "broken.xml"));
    assert(menu.GetCurPath() == cur && menu.BuildServiceVisibilityPreview({10}).ok());
    for (const std::string invalid : {"", "bad", "-1", "+1", "2147483648", "10x", " 10"})
    {
        const std::string xml = "<Service><userservice id='" + invalid + "'/></Service>";
        Write("invalid-id.xml", xml.c_str());
        assert(!menu.LoadXml("template.xml", "invalid-id.xml"));
        assert(menu.GetCurPath() == cur && menu.BuildServiceVisibilityPreview({10}).ok());
    }
    Write("new.xml", "<Service><userservice id='30'><RoleBtn name='Other'/></userservice></Service>");
    assert(menu.LoadXml("template.xml", "new.xml"));
    assert(menu.GetCurPos() == 0 && !menu.BuildServiceVisibilityPreview({10}).ok());
    assert(menu.BuildServiceVisibilityPreview({30}).ok());
    char single[] = "template.xml";
    assert(menu.LoadXml(single));
    assert(!menu.BuildServiceVisibilityPreview({30}).error.empty());
    Write("none.xml", "<Service/>");
    assert(menu.LoadXml("template.xml", "none.xml"));
    assert(menu.BuildServiceVisibilityPreview({}).ok());
    assert(!menu.BuildServiceVisibilityPreview({10}).ok());
    std::puts("PASS: integer IDs, ranges, union, paths, nesting, duplicates, diagnostics, state and reload.");
}
