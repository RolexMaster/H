// Main test course for the actual workspace XML (2026-12-03).
// Run from cpp/softkey-panel. Loads only the real XML; never writes it.
// Korean MBCS build: /source-charset:utf-8 /execution-charset:.949 /D_MBCS
// The narrow path literal must use the runtime Windows ANSI code page, not u8.
#include "SoftkeyMenu.h"
#include <cstdio>
#include <fcntl.h>
#include <io.h>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>

namespace
{
void Check(bool ok, const char* message)
{
    if (!ok) throw std::runtime_error(message);
}

bool SameInfo(const softkey::FuncBtnInfo& a, const softkey::FuncBtnInfo& b)
{
    return a.rolePos == b.rolePos && a.pos == b.pos && a.row == b.row
        && a.column == b.column && a.depth == b.depth && a.name == b.name
        && a.cmdId == b.cmdId && a.visible == b.visible && a.popupBtn == b.popupBtn
        && a.pwrCtl == b.pwrCtl && a.sliderBtn == b.sliderBtn && a.switchBtn == b.switchBtn
        && a.pressed == b.pressed && a.backBtn == b.backBtn && a.attributes == b.attributes
        && a.selected == b.selected && a.hasChildren == b.hasChildren
        && a.duplicatePos == b.duplicatePos;
}

void CheckSelection(const softkey::SoftkeyMenu& menu, int selectedPos)
{
    int selected = 0;
    for (const auto& button : menu.GetCurDepthFuncBtnInfo())
    {
        Check(button.depth == 0, "Unexpected depth change");
        if (button.selected)
        {
            ++selected;
            Check(button.pos == selectedPos, "Wrong selected position");
        }
    }
    Check(selected == (selectedPos ? 1 : 0), "Wrong selection count");
}

void PrintCase(const wchar_t* description)
{
    static int number = 0;
    std::wcout << L"\n[Case " << ++number << L"] " << description << L'\n';
}

const wchar_t* ResultName(softkey::NavigateResult result)
{
    switch (result)
    {
    case softkey::NavigateResult::Invalid: return L"Invalid";
    case softkey::NavigateResult::Entered: return L"Entered";
    case softkey::NavigateResult::Leaf: return L"Leaf";
    case softkey::NavigateResult::Back: return L"Back";
    }
    return L"Unknown";
}

void Expect(bool actual, bool expected)
{
    std::wcout << L"Result: " << (actual ? L"true" : L"false")
               << L" (expected: " << (expected ? L"true" : L"false") << L")\n";
    Check(actual == expected, "Unexpected bool result in scripted case");
}

void Expect(softkey::NavigateResult actual, softkey::NavigateResult expected)
{
    std::wcout << L"Result: " << ResultName(actual)
               << L" (expected: " << ResultName(expected) << L")\n";
    Check(actual == expected, "Unexpected navigation result in scripted case");
}

void CheckPage(const softkey::SoftkeyMenu& menu, int rolePos, std::size_t count, int selectedPos)
{
    const auto buttons = menu.GetCurDepthFuncBtnInfo();
    Check(buttons.size() == count, "Wrong button count in scripted case");
    for (const auto& button : buttons)
        Check(button.rolePos == rolePos && button.depth == 0, "Unexpected role/depth in scripted case");
    CheckSelection(menu, selectedPos);
}
}

int main()
{
    _setmode(_fileno(stdout), _O_U16TEXT);
    _setmode(_fileno(stderr), _O_U16TEXT);
    try
    {
        using namespace softkey;
        // Run from cpp/softkey-panel. Original file is only read.
        char path[] = "../../전단 지휘관.xml";
        SoftkeyMenu menu;
        FuncBtnInfo info;
        Check(!menu.GetCurDepthFuncBtnInfo(5, info), "Lookup before LoadXml must fail");
        std::wcout << L"XML: 전단 지휘관.xml\n";
        std::wcout << L"=== 단계별 API 호출 테스트 ===\n";

        PrintCase(L"LoadXml(path) -> PrintCurDepthButtons(): XML 읽기, 역할 미선택");
        Expect(menu.LoadXml(path), true);
        menu.PrintCurDepthButtons();
        Check(menu.GetCurDepthFuncBtnInfo().empty(), "Load must not select a role");
        Check(!menu.GetCurDepthFuncBtnInfo(5, info), "Lookup without a role must fail");

        PrintCase(L"SetCurPos(1) -> PrintCurDepthButtons(): 역할 1의 첫 뎁스");
        Expect(menu.SetCurPos(1), true);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 0);

        // Navigation and console output are separate operations.
        PrintCase(L"NavigateTo(1) -> PrintCurDepthButtons(): 끝단 버튼, 뎁스 0 유지");
        Expect(menu.NavigateTo(1), NavigateResult::Leaf);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"SetCurPos(2) -> PrintCurDepthButtons(): 기능 버튼이 없는 역할로 전환");
        Expect(menu.SetCurPos(2), true);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 2, 0, 0);
        Check(!menu.GetCurDepthFuncBtnInfo(5, info), "Lookup in empty role must fail");

        PrintCase(L"NavigateTo(1) -> PrintCurDepthButtons(): 빈 역할에는 해당 기능 버튼이 없음");
        Expect(menu.NavigateTo(1), NavigateResult::Invalid);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 2, 0, 0);

        PrintCase(L"SetCurPos(1) -> PrintCurDepthButtons(): 역할 1로 복귀, 기능 선택 초기화");
        Expect(menu.SetCurPos(1), true);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 0);

        PrintCase(L"NavigateTo(1) -> PrintCurDepthButtons(): 끝단 버튼 첫 번째 클릭");
        Expect(menu.NavigateTo(1), NavigateResult::Leaf);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"NavigateTo(1) -> PrintCurDepthButtons(): 같은 끝단 버튼 재클릭, 더 내려가지 않음");
        Expect(menu.NavigateTo(1), NavigateResult::Leaf);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"NavigateTo(23) -> PrintCurDepthButtons(): 역할 1에 중복 pos=23, 기존 상태 유지");
        Expect(menu.NavigateTo(23), NavigateResult::Invalid);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"NavigateTo(0) -> PrintCurDepthButtons(): 기능 번호 범위 미만, 기존 상태 유지");
        Expect(menu.NavigateTo(0), NavigateResult::Invalid);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"NavigateTo(50) -> PrintCurDepthButtons(): 기능 번호 범위 초과, 기존 상태 유지");
        Expect(menu.NavigateTo(50), NavigateResult::Invalid);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"SetCurPos(0) -> PrintCurDepthButtons(): 잘못된 역할 번호, 역할 1 유지");
        Expect(menu.SetCurPos(0), false);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"SetCurPos(22) -> PrintCurDepthButtons(): 없는 역할, 역할 1 유지");
        Expect(menu.SetCurPos(22), false);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 1);

        PrintCase(L"SetCurPos(3) -> PrintCurDepthButtons(): 다른 역할의 첫 뎁스로 전환");
        Expect(menu.SetCurPos(3), true);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 3, 41, 0);

        PrintCase(L"NavigateTo(2) -> PrintCurDepthButtons(): 현재 역할 3의 기능 번호 2 처리");
        Expect(menu.NavigateTo(2), NavigateResult::Leaf);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 3, 41, 2);

        PrintCase(L"SetCurPos(21) -> PrintCurDepthButtons(): 마지막 역할로 전환");
        Expect(menu.SetCurPos(21), true);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 21, 38, 0);

        PrintCase(L"NavigateTo(1) -> PrintCurDepthButtons(): 역할 21의 끝단 버튼 처리");
        Expect(menu.NavigateTo(1), NavigateResult::Leaf);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 21, 38, 1);

        PrintCase(L"GetCurDepthFuncBtnInfo() -> PrintCurDepthButtons(): 목록 조회 후 상태 유지");
        const auto snapshot = menu.GetCurDepthFuncBtnInfo();
        std::wcout << L"Result: " << snapshot.size() << L" buttons (expected: 38)\n";
        menu.PrintCurDepthButtons();
        CheckPage(menu, 21, 38, 1);

        PrintCase(L"SetCurPos(21) -> PrintCurDepthButtons(): 같은 역할 재지정, 기능 선택 초기화");
        Expect(menu.SetCurPos(21), true);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 21, 38, 0);

        PrintCase(L"LoadXml(path) -> PrintCurDepthButtons(): 다시 읽으면 역할 선택 초기화");
        Expect(menu.LoadXml(path), true);
        menu.PrintCurDepthButtons();
        Check(menu.GetCurDepthFuncBtnInfo().empty(), "Reload clears the role in scripted case");
        Check(snapshot.size() == 38 && snapshot[0].rolePos == 21 && snapshot[0].selected,
              "Returned snapshot survives role reset and reload");

        PrintCase(L"NavigateTo(1) -> PrintCurDepthButtons(): 다시 읽은 뒤 역할을 지정하지 않았으므로 이동 불가");
        Expect(menu.NavigateTo(1), NavigateResult::Invalid);
        menu.PrintCurDepthButtons();
        Check(menu.GetCurDepthFuncBtnInfo().empty(), "Invalid activation must not select a role");

        PrintCase(L"SetCurPos(1) -> PrintCurDepthButtons(): 다시 역할 지정 후 정상 표시");
        Expect(menu.SetCurPos(1), true);
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 0);
        PrintCase(L"GetCurDepthFuncBtnInfo(5, info) -> PrintCurDepthButtons(): 현재 뎁스의 버튼 하나 조회");
        Expect(menu.GetCurDepthFuncBtnInfo(5, info), true);
        Check(info.rolePos == 1 && info.pos == 5 && info.depth == 0
              && info.row == 0 && info.column == 4 && info.cmdId == L"1013"
              && info.visible == L"O", "Wrong actual pos=5 button information");
        std::wcout << L"Button: pos=" << info.pos << L" name=" << info.name
                   << L" cmdId=" << info.cmdId << L" visible=" << info.visible << L'\n';
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 0);
        const auto singleSnapshot = info;

        PrintCase(L"GetCurDepthFuncBtnInfo(23, info) -> PrintCurDepthButtons(): 중복 번호 조회 실패");
        Expect(menu.GetCurDepthFuncBtnInfo(23, info), false);
        Check(SameInfo(info, singleSnapshot), "Failed duplicate lookup must preserve info");
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 0);

        PrintCase(L"GetCurDepthFuncBtnInfo(0/50, info) -> PrintCurDepthButtons(): 범위 밖 조회 실패");
        Expect(menu.GetCurDepthFuncBtnInfo(0, info), false);
        Expect(menu.GetCurDepthFuncBtnInfo(50, info), false);
        Check(SameInfo(info, singleSnapshot), "Failed range lookup must preserve info");
        menu.PrintCurDepthButtons();
        CheckPage(menu, 1, 51, 0);
        std::wcout << L"PASS: 25 scripted API cases\n"
                   << L"=== 전체 역할/기능 버튼 검사 ===\n";

        // Counts independently obtained with System.Xml.XmlDocument.
        const std::size_t expected[] = {51, 0, 41, 32, 33, 48, 22, 20, 36, 0, 38,
                                       23, 33, 39, 16, 0, 24, 19, 42, 42, 38};
        int total = 0, leaves = 0, duplicateGroups = 0, duplicateItems = 0;
        for (int role = 1; role <= 21; ++role)
        {
            Check(menu.SetCurPos(role), "Select every actual role, including 15..21");
            const auto buttons = menu.GetCurDepthFuncBtnInfo();
            Check(buttons.size() == expected[role - 1], "Actual XML button count mismatch");
            CheckSelection(menu, 0);
            std::map<int, int> counts;
            int previous = 0;
            for (const auto& button : buttons)
            {
                ++counts[button.pos];
                ++total;
                Check(button.rolePos == role && button.depth == 0, "Wrong role/depth");
                Check(button.pos >= previous && button.pos >= 1 && button.pos <= 49, "Position order/range");
                previous = button.pos;
                Check(button.row == (button.pos - 1) / 7 && button.column == (button.pos - 1) % 7,
                      "Incorrect 7x7 coordinates");
                Check(!button.hasChildren && button.backBtn.empty(), "Unexpected children/backBtn in original");
                Check(button.name == button.attributes.at(L"name"), "Name extraction mismatch");
                Check(button.cmdId == button.attributes.at(L"cmdId"), "cmdId extraction mismatch");
            }
            std::wostringstream captured;
            auto* original = std::wcout.rdbuf(captured.rdbuf());
            menu.PrintCurDepthButtons();
            std::wcout.rdbuf(original);
            Check(captured.str().find(L"Depth: 0") != std::wstring::npos, "Console depth output");
            for (const auto& button : buttons)
            {
                Check(button.duplicatePos == (counts[button.pos] > 1), "Duplicate flag mismatch");
                // Names may wrap across grid lines; every position must be present.
                Check(captured.str().find(L"pos=" + std::to_wstring(button.pos)) != std::wstring::npos,
                      "Missing grid position");
                FuncBtnInfo single = singleSnapshot;
                if (button.duplicatePos)
                {
                    Check(!menu.GetCurDepthFuncBtnInfo(button.pos, single), "Duplicate lookup must fail");
                    Check(SameInfo(single, singleSnapshot), "Failed lookup changed info");
                }
                else
                {
                    Check(menu.GetCurDepthFuncBtnInfo(button.pos, single), "Unique lookup must succeed");
                    Check(SameInfo(single, button), "Single lookup must return every field");
                }
            }
            std::wcout << L"rolePos=" << role << L" buttons=" << buttons.size() << L'\n';
            // Show the initial list too, including roles with no function buttons.
            std::wcout << captured.str();
            for (const auto& entry : counts)
            {
                Check(menu.SetCurPos(role), "Reset role to first depth");
                CheckSelection(menu, 0);
                if (entry.second > 1)
                {
                    ++duplicateGroups;
                    duplicateItems += entry.second;
                    Check(menu.NavigateTo(entry.first) == NavigateResult::Invalid, "Ambiguous activation must fail");
                    menu.PrintCurDepthButtons();
                    CheckSelection(menu, 0);
                    std::wcout << L"duplicatePos=" << entry.first << L"(" << entry.second << L")\n";
                }
                else
                {
                    Check(menu.NavigateTo(entry.first) == NavigateResult::Leaf, "Actual direct button is a leaf");
                    menu.PrintCurDepthButtons();
                    CheckSelection(menu, entry.first);
                    ++leaves;
                }
            }
            std::wcout << L"PASS: rolePos=" << role << L'\n';
        }
        Check(total == 597 && leaves == 589 && duplicateGroups == 4 && duplicateItems == 8,
              "Actual XML totals changed");
        Check(!menu.SetCurPos(0) && !menu.SetCurPos(22), "Missing roles must fail");
        Check(menu.LoadXml(path) && menu.GetCurDepthFuncBtnInfo().empty(), "Reload resets selection");
        Check(!menu.GetCurDepthFuncBtnInfo(5, info) && SameInfo(info, singleSnapshot),
              "Lookup after reload must fail and preserve the earlier snapshot");
        std::wcout << L"PASS: roles=21, functions=597, unique leaf activations=589, duplicate groups=4, duplicate items=8\n"
                   << L"PASS: Korean path/names, positions, 7x7 coordinates, selection, console output, unchanged leaf depth, reload\n"
                   << L"PASS: single-position lookup, all fields, duplicates, invalid positions, missing role, empty role, snapshots\n"
                   << L"LIMIT: no nested FuncBtn or backBtn attributes in this original XML\n";
        return 0;
    }
    catch (const std::exception& error)
    {
        std::wcerr << L"FAIL: ";
        for (const char* p = error.what(); *p; ++p) std::wcerr << static_cast<wchar_t>(*p);
        std::wcerr << L'\n';
        return 1;
    }
}
