// Simple main: call the menu API directly, then explicitly print the current page.
// Run from cpp/softkey-panel. The original XML is read only.
// Korean MBCS build: /source-charset:utf-8 /execution-charset:.949 /D_MBCS
#include "stdafx.h"
#include "SoftkeyMenu.h"
#include <cstdio>
#include <stdexcept>

int main(int argc, char* argv[])
{
    softkey::SoftkeyMenu menu;
    if (argc >= 3)
    {
        if (!menu.LoadXml(argv[1], argv[2])) return 1;
        std::printf("Loaded XML pair: %zu template roles, %zu UserSKP XML elements.\n",
                    menu.GetRoleBtnInfo().size(), menu.GetUserSkpDocument().Size());
        if (argc > 3)
        {
            std::vector<int> serviceIds;
            for (int i = 3; i < argc; ++i)
            {
                const std::string text(argv[i]);
                try
                {
                    if (text.empty() || text.find_first_not_of("0123456789") != std::string::npos)
                        throw std::invalid_argument("service id");
                    serviceIds.push_back(std::stoi(text));
                }
                catch (const std::exception&)
                {
                    std::fprintf(stderr, "Invalid service ID: %s (expected 0..INT_MAX)\n", argv[i]);
                    return 2;
                }
            }
            softkey::ServiceVisibilityDiagnostics diagnostics;
            if (!menu.ApplyServiceVisibility(serviceIds, &diagnostics))
            {
                std::fprintf(stderr, "Visibility not applied: %s\nUnknown services: %zu, unmatched/ambiguous buttons: %zu\n",
                             diagnostics.error.c_str(), diagnostics.missingServiceIds.size(), diagnostics.issues.size());
                return 1;
            }
            for (const auto& role : menu.GetRoleBtnInfo())
                std::printf("%s %d %s\n", role.visible.c_str(), role.pos, role.name.c_str());
            for (const auto& page : menu.GetAllPageInfo())
                for (const auto& button : page.buttons)
                {
                    std::printf("%s ", button.visible.c_str());
                    for (const auto pos : page.path) std::printf("%d/", pos);
                    std::printf("%d %s\n", button.pos, button.name.c_str());
                }
            return 0;
        }
        return 0;
    }
    if (argc != 1)
    {
        std::fprintf(stderr, "Usage: softkey_menu_example.exe [template.xml UserSKP.xml [service-id...]]\n");
        return 2;
    }
    softkey::FuncBtnInfo info;
    char path[] = "../../전단 지휘관.xml";

    std::printf("\n[1] LoadXml: XML 읽기\n");
    bool loaded = menu.LoadXml(path);
    if (!loaded) return 1;
    menu.PrintCurDepthButtons();

    std::printf("\n[2] SetCurPos(1): 역할 1의 첫 뎁스\n");
    menu.SetCurPos(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[3] NavigateTo(1): 끝단 버튼, 현재 뎁스 유지\n");
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[4] SetCurPos(2): 기능 버튼이 없는 역할\n");
    menu.SetCurPos(2);
    menu.PrintCurDepthButtons();

    std::printf("\n[5] NavigateTo(1): 없는 버튼, 현재 상태 유지\n");
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[6] SetCurPos(1): 역할 1로 복귀\n");
    menu.SetCurPos(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[7] NavigateTo(1): 끝단 버튼 재클릭\n");
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[8] GetCurDepthFuncBtnInfo(5, info): 버튼 하나 조회\n");
    bool found = menu.GetCurDepthFuncBtnInfo(5, info);
    std::printf("found=%s\n", found ? "true" : "false");
    if (found)
    {
        std::printf("pos=%d name=%s cmdId=%s visible=%s backBtn=%s\n",
                    info.pos, info.name.c_str(), info.cmdId.c_str(),
                    info.visible.c_str(), info.backBtn.c_str());
    }
    menu.PrintCurDepthButtons();

    std::printf("\n[9] GetCurDepthFuncBtnInfo(): 현재 뎁스 전체 조회\n");
    const auto buttons = menu.GetCurDepthFuncBtnInfo();
    std::printf("Button count=%zu\n", buttons.size());
    menu.PrintCurDepthButtons();

    std::printf("\n[10] NavigateTo(23): 중복 번호, 현재 상태 유지\n");
    menu.NavigateTo(23);
    menu.PrintCurDepthButtons();
    found = menu.GetCurDepthFuncBtnInfo(23, info);
    std::printf("Duplicate lookup found=%s\n", found ? "true" : "false");

    std::printf("\n[11] NavigateTo(0/50): 범위 밖 번호, 현재 상태 유지\n");
    menu.NavigateTo(0);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(50);
    menu.PrintCurDepthButtons();

    std::printf("\n[12] SetCurPos(0/22): 없는 역할, 현재 상태 유지\n");
    menu.SetCurPos(0);
    menu.PrintCurDepthButtons();
    menu.SetCurPos(22);
    menu.PrintCurDepthButtons();

    std::printf("\n[13] SetCurPos(3), NavigateTo(2): 다른 역할 탐색\n");
    menu.SetCurPos(3);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(2);
    menu.PrintCurDepthButtons();

    std::printf("\n[14] SetCurPos(21), NavigateTo(1): 마지막 역할 탐색\n");
    menu.SetCurPos(21);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[15] SetCurPos(21): 같은 역할의 첫 뎁스로 초기화\n");
    menu.SetCurPos(21);
    menu.PrintCurDepthButtons();

    // NavigateBack is private. In XML with backBtn=true, NavigateTo(pos) goes up.
    // Nested pages/back buttons are controlled by the loaded XML.
    std::printf("\n[16] LoadXml: 다시 읽으면 역할 선택 초기화\n");
    loaded = menu.LoadXml(path);
    if (!loaded) return 1;
    menu.PrintCurDepthButtons();

    std::printf("\n[17] NavigateTo(1): 역할 미선택 상태에서는 이동 불가\n");
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[18] SetCurPos(1): 다시 역할 지정\n");
    menu.SetCurPos(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[19] GetRoleBtnInfo(): 역할 버튼 전체 조회\n");
    const auto roles = menu.GetRoleBtnInfo();
    std::printf("Role count=%zu\n", roles.size());
    for (const auto& role : roles)
        std::printf("pos=%d name=%s visible=%s selected=%s\n",
            role.pos, role.name.c_str(), role.visible.c_str(), role.selected ? "true" : "false");

    std::printf("\n[20] GetRoleBtnInfo(3, roleInfo): 역할 조회, 현재 역할은 유지\n");
    softkey::RoleBtnInfo roleInfo;
    found = menu.GetRoleBtnInfo(3, roleInfo);
    std::printf("found=%s\n", found ? "true" : "false");
    if (found)
        std::printf("pos=%d name=%s visible=%s\n",
            roleInfo.pos, roleInfo.name.c_str(), roleInfo.visible.c_str());
    menu.PrintCurDepthButtons();

    std::printf("\n[21] GetRoleBtnInfo(0, roleInfo): 실패하면 기존 조회 정보 유지\n");
    found = menu.GetRoleBtnInfo(0, roleInfo);
    std::printf("found=%s retained pos=%d name=%s\n",
        found ? "true" : "false", roleInfo.pos, roleInfo.name.c_str());

    std::printf("\n[22] GetCurPath(), GetCurDepth(): 현재 경로와 뎁스 조회\n");
    auto currentPath = menu.GetCurPath();
    for (std::size_t i = 0; i < currentPath.size(); ++i)
        std::printf("%s%d", i ? " -> " : "Path: ", currentPath[i]);
    std::printf("\nDepth: %d\n", menu.GetCurDepth());

    std::printf("\n[23] NavigateTo(5): 끝단 버튼이면 경로와 뎁스 유지\n");
    menu.NavigateTo(5);
    currentPath = menu.GetCurPath();
    for (std::size_t i = 0; i < currentPath.size(); ++i)
        std::printf("%s%d", i ? " -> " : "Path: ", currentPath[i]);
    std::printf("\nDepth: %d\n", menu.GetCurDepth());

    std::printf("\n[24] SetCurPos(2): 기능 버튼이 없는 역할의 경로와 뎁스\n");
    menu.SetCurPos(2);
    currentPath = menu.GetCurPath();
    for (std::size_t i = 0; i < currentPath.size(); ++i)
        std::printf("%s%d", i ? " -> " : "Path: ", currentPath[i]);
    std::printf("\nDepth: %d\n", menu.GetCurDepth());

    std::printf("\n[25] LoadXml: 다시 읽으면 빈 경로, 뎁스 -1\n");
    loaded = menu.LoadXml(path);
    if (!loaded) return 1;
    currentPath = menu.GetCurPath();
    std::printf("Path count=%zu Depth=%d\n", currentPath.size(), menu.GetCurDepth());

    std::printf("\n[26] GetFuncBtnInfoByPath({1, 5}, info): 역할 선택 없이 직접 조회\n");
    found = menu.GetFuncBtnInfoByPath({1, 5}, info);
    std::printf("found=%s\n", found ? "true" : "false");
    if (found)
        std::printf("role=%d pos=%d name=%s target depth=%zu current depth=%d\n",
            info.rolePos, info.pos, info.name.c_str(), info.depth, menu.GetCurDepth());

    // This particular deeper path does not exist in the supplied XML.
    std::printf("\n[27] GetFuncBtnInfoByPath({1, 3, 5, 4}, info): 없는 경로는 실패\n");
    found = menu.GetFuncBtnInfoByPath({1, 3, 5, 4}, info);
    std::printf("found=%s retained pos=%d name=%s\n",
        found ? "true" : "false", info.pos, info.name.c_str());

    std::printf("\n[28] 현재 경로에 버튼 번호를 붙여 조회\n");
    menu.SetCurPos(1);
    menu.NavigateTo(5);
    currentPath = menu.GetCurPath();
    currentPath.push_back(5);
    found = menu.GetFuncBtnInfoByPath(currentPath, info);
    std::printf("found=%s pos=%d selected=%s current depth=%d\n",
        found ? "true" : "false", info.pos, info.selected ? "true" : "false", menu.GetCurDepth());

    std::printf("\n[29] GetFuncBtnInfoByPath({1, 23}, info): 중복 번호는 실패\n");
    found = menu.GetFuncBtnInfoByPath({1, 23}, info);
    std::printf("found=%s retained pos=%d name=%s\n",
        found ? "true" : "false", info.pos, info.name.c_str());

    std::printf("\n[30] GetPageCount(): 모든 뎁스의 화면 수\n");
    std::printf("Page count=%zu\n", menu.GetPageCount());

    std::printf("\n[31] GetAllPageInfo(): 다이얼로그 사전 생성용 경로와 버튼 정보\n");
    const auto pages = menu.GetAllPageInfo();
    for (std::size_t pageIndex = 0; pageIndex < pages.size(); ++pageIndex)
    {
        const auto& page = pages[pageIndex];
        std::printf("Page[%zu] depth=%zu path=", pageIndex, page.depth);
        for (std::size_t i = 0; i < page.path.size(); ++i)
            std::printf("%s%d", i ? " -> " : "", page.path[i]);
        std::printf(" buttons=%zu\n", page.buttons.size());
        for (const auto& button : page.buttons)
            std::printf("  pos=%d name=%s visible=%s duplicate=%s\n", button.pos,
                button.name.c_str(), button.visible.c_str(), button.duplicatePos ? "true" : "false");
    }
    // In MFC, pages.size() is the dialog count. For each pages[i].buttons,
    // map button.pos - 1 through your explicit 49 resource IDs, then set text.
    // Duplicate positions cannot be assigned to one slot; mark/disable that slot.
    // Keep pages[i].path to find the dialog matching menu.GetCurPath() later.
    std::printf("Current path after query: ");
    currentPath = menu.GetCurPath();
    for (std::size_t i = 0; i < currentPath.size(); ++i)
        std::printf("%s%d", i ? " -> " : "", currentPath[i]);
    std::printf("\nCurrent depth=%d\n", menu.GetCurDepth());

    std::printf("\n[32] FindPageIndex: 역할 페이지의 배열 인덱스\n");
    std::printf("{1} -> %d\n", menu.FindPageIndex({1}));
    std::printf("{21} -> %d\n", menu.FindPageIndex({21}));

    // A path must identify an actual page, not just a function button.
    std::printf("\n[33] FindPageIndex: 길이가 다른 경로와 끝단 버튼\n");
    std::printf("{1,3} -> %d\n", menu.FindPageIndex({1,3}));
    std::printf("{1,3,5} -> %d\n", menu.FindPageIndex({1,3,5}));
    std::printf("{1,3,5,4} -> %d\n", menu.FindPageIndex({1,3,5,4}));
    std::printf("{1,5} (leaf) -> %d\n", menu.FindPageIndex({1,5}));

    std::printf("\n[34] FindPageIndex: 현재 경로와 없는 페이지\n");
    int pageIndex = menu.FindPageIndex(menu.GetCurPath());
    std::printf("Current page index=%d\n", pageIndex);
    if (pageIndex >= 0)
        std::printf("Saved page buttons=%zu\n", pages[static_cast<std::size_t>(pageIndex)].buttons.size());
    // In MFC, if (pageIndex >= 0) ShowPage(pageIndex) displays m_pages[pageIndex].
    std::printf("{} -> %d\n", menu.FindPageIndex({}));
    std::printf("{0} -> %d\n", menu.FindPageIndex({0}));
    std::printf("{22} -> %d\n", menu.FindPageIndex({22}));
    std::printf("{1,23} (duplicate) -> %d\n", menu.FindPageIndex({1,23}));

    std::printf("\n[35] GetCurPos(): 현재 역할 버튼의 pos 조회\n");
    int rolePos = menu.GetCurPos();
    std::printf("Current role pos=%d\n", rolePos);
    std::printf("Role page index=%d\n", menu.FindPageIndex({rolePos}));
    // This is a child of the ROLE'S first page. It is a leaf in the original XML.
    std::printf("{current role,5} page index=%d\n", menu.FindPageIndex({rolePos,5}));
    // For the actually displayed page at any depth, retain the complete path.
    std::printf("Current page index=%d\n", menu.FindPageIndex(menu.GetCurPath()));

    std::printf("\n[36] GetCurPos(): 빈 역할, 실패한 변경, 재로드\n");
    menu.SetCurPos(2);
    std::printf("Empty role pos=%d\n", menu.GetCurPos());
    bool changedRole = menu.SetCurPos(22);
    std::printf("SetCurPos(22)=%s retained role pos=%d\n",
        changedRole ? "true" : "false", menu.GetCurPos());
    loaded = menu.LoadXml(path);
    if (!loaded) return 1;
    std::printf("After reload, no role selected: pos=%d\n", menu.GetCurPos());

    std::printf("\n[37] 중첩 페이지: 역할 6 -> 기능 28 -> 기능 1\n");
    menu.SetCurPos(6);
    menu.NavigateTo(28);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::printf("\n[38] targetPath 이동과 XML 상위 페이지 복귀\n");
    found = menu.GetCurDepthFuncBtnInfo(9, info);
    if (found && !info.targetPath.empty())
    {
        std::printf("pos=9 targetPath=%s\n", info.targetPath.c_str());
        const auto result = menu.NavigateTo(9);
        std::printf("Entered=%s pageIndex=%d depth=%d\n",
            result == softkey::NavigateResult::Entered ? "true" : "false",
            menu.FindPageIndex(menu.GetCurPath()), menu.GetCurDepth());
        menu.PrintCurDepthButtons();
    }
    else std::printf("pos=9 has no targetPath. Configure a page path in the XML editor.\n");
    menu.NavigateTo(49); // Only backBtn=O/true causes a back operation.
    menu.PrintCurDepthButtons();

    std::printf("\nEND: 38 direct-call scenarios completed.\n");
    return 0;
}
