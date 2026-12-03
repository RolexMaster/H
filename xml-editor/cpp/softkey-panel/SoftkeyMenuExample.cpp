// Simple main: call the menu API directly, then explicitly print the current page.
// Run from cpp/softkey-panel. The original XML is read only.
// Korean MBCS build: /source-charset:utf-8 /execution-charset:.949 /D_MBCS
#include "SoftkeyMenu.h"
#include <cstdio>
#include <fcntl.h>
#include <io.h>
#include <iostream>

int main()
{
    _setmode(_fileno(stdout), _O_U16TEXT);
    _setmode(_fileno(stderr), _O_U16TEXT);
    std::wcout << std::boolalpha;

    softkey::SoftkeyMenu menu;
    softkey::FuncBtnInfo info;
    char path[] = "../../전단 지휘관.xml";

    std::wcout << L"\n[1] LoadXml: XML 읽기\n";
    bool loaded = menu.LoadXml(path);
    if (!loaded) return 1;
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[2] SetCurPos(1): 역할 1의 첫 뎁스\n";
    menu.SetCurPos(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[3] NavigateTo(1): 끝단 버튼, 현재 뎁스 유지\n";
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[4] SetCurPos(2): 기능 버튼이 없는 역할\n";
    menu.SetCurPos(2);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[5] NavigateTo(1): 없는 버튼, 현재 상태 유지\n";
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[6] SetCurPos(1): 역할 1로 복귀\n";
    menu.SetCurPos(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[7] NavigateTo(1): 끝단 버튼 재클릭\n";
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[8] GetCurDepthFuncBtnInfo(5, info): 버튼 하나 조회\n";
    bool found = menu.GetCurDepthFuncBtnInfo(5, info);
    std::wcout << L"found=" << found << L'\n';
    if (found)
    {
        std::wcout << L"pos=" << info.pos << L" name=" << info.name
                   << L" cmdId=" << info.cmdId << L" visible=" << info.visible
                   << L" backBtn=" << info.backBtn << L'\n';
    }
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[9] GetCurDepthFuncBtnInfo(): 현재 뎁스 전체 조회\n";
    const auto buttons = menu.GetCurDepthFuncBtnInfo();
    std::wcout << L"Button count=" << buttons.size() << L'\n';
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[10] NavigateTo(23): 중복 번호, 현재 상태 유지\n";
    menu.NavigateTo(23);
    menu.PrintCurDepthButtons();
    found = menu.GetCurDepthFuncBtnInfo(23, info);
    std::wcout << L"Duplicate lookup found=" << found << L'\n';

    std::wcout << L"\n[11] NavigateTo(0/50): 범위 밖 번호, 현재 상태 유지\n";
    menu.NavigateTo(0);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(50);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[12] SetCurPos(0/22): 없는 역할, 현재 상태 유지\n";
    menu.SetCurPos(0);
    menu.PrintCurDepthButtons();
    menu.SetCurPos(22);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[13] SetCurPos(3), NavigateTo(2): 다른 역할 탐색\n";
    menu.SetCurPos(3);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(2);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[14] SetCurPos(21), NavigateTo(1): 마지막 역할 탐색\n";
    menu.SetCurPos(21);
    menu.PrintCurDepthButtons();
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[15] SetCurPos(21): 같은 역할의 첫 뎁스로 초기화\n";
    menu.SetCurPos(21);
    menu.PrintCurDepthButtons();

    // NavigateBack is private. In XML with backBtn=true, NavigateTo(pos) goes up.
    // This original XML contains no nested FuncBtn or backBtn attributes.
    std::wcout << L"\n[16] LoadXml: 다시 읽으면 역할 선택 초기화\n";
    loaded = menu.LoadXml(path);
    if (!loaded) return 1;
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[17] NavigateTo(1): 역할 미선택 상태에서는 이동 불가\n";
    menu.NavigateTo(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\n[18] SetCurPos(1): 다시 역할 지정\n";
    menu.SetCurPos(1);
    menu.PrintCurDepthButtons();

    std::wcout << L"\nEND: 18 direct-call scenarios completed.\n";
    return 0;
}
