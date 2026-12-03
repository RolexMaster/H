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
        std::wcout << L"XML: 전단 지휘관.xml\n";
        Check(menu.LoadXml(path), "Load actual XML with Korean MBCS path");
        Check(menu.GetCurDepthFuncBtnInfo().empty(), "Load must not select a role");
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
                Check(captured.str().find(button.name) != std::wstring::npos, "Missing console name");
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
                    CheckSelection(menu, 0);
                    std::wcout << L"duplicatePos=" << entry.first << L"(" << entry.second << L")\n";
                }
                else
                {
                    Check(menu.NavigateTo(entry.first) == NavigateResult::Leaf, "Actual direct button is a leaf");
                    Check(!menu.NavigateBack(), "Back must stop at role root");
                    CheckSelection(menu, entry.first);
                    ++leaves;
                }
            }
            Check(!menu.NavigateBack(), "Cannot go above role root, including empty role");
            std::wcout << L"PASS: rolePos=" << role << L'\n';
        }
        Check(total == 597 && leaves == 589 && duplicateGroups == 4 && duplicateItems == 8,
              "Actual XML totals changed");
        Check(!menu.SetCurPos(0) && !menu.SetCurPos(22), "Missing roles must fail");
        Check(menu.LoadXml(path) && menu.GetCurDepthFuncBtnInfo().empty(), "Reload resets selection");
        std::wcout << L"PASS: roles=21, functions=597, unique leaf activations=589, duplicate groups=4, duplicate items=8\n"
                   << L"PASS: Korean path/names, positions, 7x7 coordinates, selection, console output, root boundary, reload\n"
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
