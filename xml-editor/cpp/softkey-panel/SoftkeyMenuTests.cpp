#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <objbase.h>
#include "SoftkeyMenu.h"
#include <cstdio>
#include <cstring>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <vector>

namespace
{
void Check(bool value, const char* message)
{
    if (!value) throw std::runtime_error(message);
}

// Test files are unique and separate from the user's XML. The Korean suffix
// also exercises the public UTF-8 char* filename contract with the real loader.
class TempXml
{
public:
    TempXml()
    {
        wchar_t directory[MAX_PATH] = {}, temporary[MAX_PATH] = {};
        const DWORD length = GetTempPathW(MAX_PATH, directory);
        Check(length > 0 && length < MAX_PATH, "Get temporary directory");
        Check(GetTempFileNameW(directory, L"skm", 0, temporary) != 0, "Create temporary file");
        path_ = temporary;
        const auto koreanPath = path_ + L"-한글.xml";
        if (MoveFileW(path_.c_str(), koreanPath.c_str())) path_ = koreanPath;
        else { DeleteFileW(path_.c_str()); throw std::runtime_error("Rename Korean test path"); }
        const int size = WideCharToMultiByte(CP_UTF8, 0, path_.c_str(), -1, nullptr, 0, nullptr, nullptr);
        if (size <= 0) { DeleteFileW(path_.c_str()); throw std::runtime_error("Encode test path"); }
        pathUtf8_.resize(static_cast<std::size_t>(size));
        if (!WideCharToMultiByte(CP_UTF8, 0, path_.c_str(), -1, pathUtf8_.data(), size, nullptr, nullptr))
        {
            DeleteFileW(path_.c_str());
            throw std::runtime_error("Convert test path");
        }
    }
    ~TempXml() { DeleteFileW(path_.c_str()); }
    char* Path() { return pathUtf8_.data(); }
    void Write(const char* text)
    {
        const HANDLE file = CreateFileW(path_.c_str(), GENERIC_WRITE, 0, nullptr, TRUNCATE_EXISTING,
                                        FILE_ATTRIBUTE_NORMAL, nullptr);
        Check(file != INVALID_HANDLE_VALUE, "Open test fixture");
        const DWORD count = static_cast<DWORD>(std::strlen(text));
        DWORD written = 0;
        const BOOL ok = WriteFile(file, text, count, &written, nullptr);
        CloseHandle(file);
        Check(ok && written == count, "Write test fixture");
    }
private:
    std::wstring path_;
    std::vector<char> pathUtf8_;
};

class Capture
{
public:
    explicit Capture(std::wostream& stream) : stream_(stream), original_(stream.rdbuf(text.rdbuf())) {}
    ~Capture() { stream_.rdbuf(original_); }
    std::wostringstream text;
private:
    std::wostream& stream_;
    std::wstreambuf* original_;
};

const char* fixture = u8R"xml(<Service><User name="테스트">
  <RoleBtn name="기본" pos="1">
    <FuncBtn name="설정" pos="49" visible="X" />
    <FuncBtn name="문서관리" pos="1">
      <FuncBtn name="새 문서" pos="1" cmdId="101" visible="O" popupBtn="O" pwrCtl="X"
               sliderBtn="X" switchBtn="O" pressed="X" backBtn="X" custom="A &amp; B" />
      <FuncBtn name="최근 문서" pos="2">
        <FuncBtn name="문서 A" pos="00049" cmdId="99999999999999999999" />
      </FuncBtn>
    </FuncBtn>
    <FuncBtn name="상위" pos="7" backBtn="O" />
    <FuncBtn name="중복1" pos="5" /><FuncBtn name="중복2" pos="05" />
    <FuncBtn pos="0" /><FuncBtn pos="50" /><FuncBtn pos="abc" />
    <FuncBtn /><FuncBtn pos="-1" /><FuncBtn pos="99999999999999999999999" />
    <Other pos="4" />
  </RoleBtn>
  <RoleBtn name="빈 역할" pos="2" />
  <RoleBtn name="중복 역할1" pos="3" /><RoleBtn name="중복 역할2" pos="03" />
  <RoleBtn name="역할21" pos="21"><FuncBtn name="도움말" pos="1" /></RoleBtn>
</User></Service>)xml";

void Run()
{
    using namespace softkey;
    SoftkeyMenu menu;
    Check(menu.GetCurDepthFuncBtnInfo().empty(), "Initial information is empty");
    Check(!menu.SetCurPos(1) && !menu.NavigateBack(), "No navigation before load");
    Check(menu.NavigateTo(1) == NavigateResult::Invalid, "No activation before load");
    {
        Capture out(std::wcout);
        menu.PrintCurDepthButtons();
        Check(out.text.str().find(L"No role selected") != std::wstring::npos, "Print unloaded state");
    }
    TempXml xml;
    xml.Write(fixture);
    Check(menu.LoadXml(xml.Path()), "Load real XML from UTF-8 Korean filename without caller COM setup");
    Check(menu.GetCurDepthFuncBtnInfo().empty(), "Load does not implicitly select a role");
    Check(menu.SetCurPos(1), "Open role at its first depth");
    auto info = menu.GetCurDepthFuncBtnInfo();
    Check(info.size() == 5 && info[0].depth == 0, "Role opens at first depth");
    for (const auto& button : info)
        Check(!button.selected, "Opening a role does not select a function");
    Check(info[0].name == L"문서관리" && info[0].hasChildren, "Submenu information");
    Check(info[1].pos == 5 && info[1].duplicatePos && info[2].name == L"중복2", "Duplicate positions preserved");
    Check(info[4].pos == 49 && info[4].row == 6 && info[4].column == 6 && info[4].visible == L"X",
          "Sorted numeric positions, grid coordinates, hidden buttons retained");
    Check(info[3].backBtn == L"O", "backBtn is available to the caller");
    Check(menu.NavigateTo(49) == NavigateResult::Leaf, "Activate root leaf before invalid requests");
    Check(!menu.SetCurPos(22) && !menu.SetCurPos(3), "Missing or ambiguous role rejected");
    Check(!menu.SetCurPos(0) && !menu.SetCurPos(-1), "Invalid role numbers rejected");
    for (const int pos : {-1, 0, 2, 5, 50})
        Check(menu.NavigateTo(pos) == NavigateResult::Invalid, "Only unique current-depth positions activate");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info[0].rolePos == 1 && info[4].selected && info[0].depth == 0, "Failures preserve role/depth/selection");
    {
        Capture out(std::wcout);
        menu.PrintCurDepthButtons();
        Check(out.text.str().find(L"문서관리") != std::wstring::npos, "Print Korean names");
        Check(out.text.str().find(L"Warning:") != std::wstring::npos, "Print malformed position diagnostics");
    }
    Check(menu.NavigateTo(1) == NavigateResult::Entered, "Enter first submenu");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info.size() == 2 && info[0].depth == 1 && !info[0].selected, "Only direct children at new depth");
    Check(info[0].cmdId == L"101" && info[0].visible == L"O" && info[0].popupBtn == L"O"
          && info[0].pwrCtl == L"X" && info[0].sliderBtn == L"X" && info[0].switchBtn == L"O"
          && info[0].pressed == L"X" && info[0].backBtn == L"X", "Known attributes retained");
    Check(info[0].attributes.at(L"custom") == L"A & B", "Unknown attributes and XML decoding retained");
    const auto snapshot = info;
    info[0].name = L"changed copy";
    Check(menu.GetCurDepthFuncBtnInfo()[0].name == L"새 문서", "Returned data does not mutate the document");
    Check(menu.NavigateTo(1) == NavigateResult::Leaf, "Leaf activation reported separately");
    Check(menu.GetCurDepthFuncBtnInfo()[0].selected && menu.GetCurDepthFuncBtnInfo()[0].depth == 1,
          "Leaf selects without changing depth");
    Check(menu.NavigateTo(2) == NavigateResult::Entered, "Enter second submenu");
    Check(menu.NavigateTo(49) == NavigateResult::Leaf, "Resolve same position relative to current parent");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info.size() == 1 && info[0].depth == 2 && info[0].cmdId == L"99999999999999999999",
          "Deep page and command text without numeric truncation");
    {
        Capture errors(std::wcerr);
        char empty[] = "", invalidUtf8[] = "\xff";
        Check(!menu.LoadXml(nullptr) && !menu.LoadXml(empty) && !menu.LoadXml(invalidUtf8), "Reject bad paths");
        xml.Write("<Service><User></Service>");
        Check(!menu.LoadXml(xml.Path()), "Reject malformed XML");
        xml.Write("<!DOCTYPE Service [<!ENTITY value 'test'>]><Service/>");
        Check(!menu.LoadXml(xml.Path()), "DTD disabled");
        Check(!errors.text.str().empty(), "Load errors are reported");
    }
    Check(menu.GetCurDepthFuncBtnInfo()[0].depth == 2 && menu.GetCurDepthFuncBtnInfo()[0].selected,
          "Failed reload preserves document and current depth");
    Check(!menu.SetCurPos(22) && !menu.SetCurPos(3), "Invalid role switch from a nested page fails");
    Check(menu.GetCurDepthFuncBtnInfo()[0].depth == 2 && menu.GetCurDepthFuncBtnInfo()[0].selected,
          "Invalid role switch preserves nested depth and selection");
    Check(menu.NavigateBack(), "Back to depth 1");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info[1].selected && info[1].depth == 1, "Back selects the submenu just left");
    Check(menu.NavigateBack() && !menu.NavigateBack(), "Back stops at role root");
    Check(menu.NavigateTo(1) == NavigateResult::Entered && menu.NavigateTo(2) == NavigateResult::Entered,
          "Enter depth 2 before reopening the same role");
    Check(menu.SetCurPos(1), "Reopen current role");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info.size() == 5 && info[0].depth == 0, "Reopening role resets to first depth");
    for (const auto& button : info)
        Check(!button.selected, "Reopening role clears prior function selection");
    Check(menu.NavigateTo(1) == NavigateResult::Entered, "Enter submenu before switching roles");
    Check(menu.SetCurPos(21), "Main API supports role positions above 14");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info.size() == 1 && info[0].rolePos == 21 && info[0].depth == 0 && !info[0].selected,
          "Switching role resets navigation context without selecting a function");
    Check(menu.SetCurPos(2) && menu.GetCurDepthFuncBtnInfo().empty(), "Empty role is valid");
    xml.Write(fixture);
    Check(menu.LoadXml(xml.Path()) && menu.GetCurDepthFuncBtnInfo().empty(), "Successful reload clears selection");
    Check(snapshot[0].name == L"새 문서", "Value snapshot survives XML reload");
    // The loader must also coexist with a caller's already-initialized MTA.
    const HRESULT initialized = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    Check(SUCCEEDED(initialized), "Initialize caller MTA");
    struct ComCleanup { ~ComCleanup() { CoUninitialize(); } } cleanup;
    Check(menu.LoadXml(xml.Path()), "Load inside caller's MTA");
    const HRESULT stillMta = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (SUCCEEDED(stillMta)) CoUninitialize();
    Check(stillMta == RPC_E_CHANGED_MODE, "Loader preserves caller COM initialization");
    xml.Write("<Service/>");
    Check(menu.LoadXml(xml.Path()) && !menu.SetCurPos(1), "Valid XML without roles clears old document");
}

void RunBackNavigation()
{
    using namespace softkey;
    TempXml xml;
    xml.Write(R"xml(<Service><User><RoleBtn name="Role" pos="1">
      <FuncBtn name="Menu" pos="1">
        <FuncBtn name="Nested" pos="1">
          <FuncBtn name="Leaf" pos="1" />
          <FuncBtn name="Back with children" pos="49" backBtn="O">
            <FuncBtn name="Must not enter" pos="1" />
          </FuncBtn>
        </FuncBtn>
        <FuncBtn pos="2" backBtn="X" /><FuncBtn pos="3" backBtn="False" />
        <FuncBtn pos="5" backBtn="True" /><FuncBtn pos="05" backBtn="X" />
        <FuncBtn name="Back" pos="49" backBtn="True" />
      </FuncBtn>
      <FuncBtn name="Root back" pos="7" backBtn="True"><FuncBtn pos="1" /></FuncBtn>
      <FuncBtn name="Root leaf" pos="9" />
    </RoleBtn></User></Service>)xml");
    SoftkeyMenu menu;
    Check(menu.LoadXml(xml.Path()) && menu.SetCurPos(1), "Load back-navigation fixture");
    Check(menu.NavigateTo(9) == NavigateResult::Leaf, "Activate root leaf");
    Check(menu.NavigateTo(7) == NavigateResult::Invalid, "Back at root cannot enter the back button's children");
    auto info = menu.GetCurDepthFuncBtnInfo();
    Check(info.back().selected && info.front().depth == 0, "Root back failure preserves prior selection");
    Check(menu.NavigateTo(1) == NavigateResult::Entered, "Enter submenu normally");
    Check(menu.NavigateTo(2) == NavigateResult::Leaf && menu.NavigateTo(3) == NavigateResult::Leaf,
          "X and False keep normal leaf behavior");
    Check(menu.NavigateTo(5) == NavigateResult::Invalid, "Ambiguous pos cannot trigger back");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info[2].selected && info.front().depth == 1, "Ambiguous back preserves selection and depth");
    Check(menu.NavigateTo(49) == NavigateResult::Back, "True invokes NavigateBack");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info.front().depth == 0 && info.front().selected, "Automatic back selects the menu just left");
    Check(menu.NavigateTo(1) == NavigateResult::Entered && menu.NavigateTo(1) == NavigateResult::Entered,
          "Enter nested page");
    Check(menu.GetCurDepthFuncBtnInfo().back().hasChildren, "Back fixture also has children");
    {
        Capture out(std::wcout);
        menu.PrintCurDepthButtons();
        Check(out.text.str().find(L"[back]") != std::wstring::npos, "Print identifies back buttons");
    }
    Check(menu.NavigateTo(49) == NavigateResult::Back, "O back takes priority over submenu entry");
    info = menu.GetCurDepthFuncBtnInfo();
    Check(info.front().depth == 1 && info.front().selected, "Automatic back moves exactly one depth");
    Check(menu.NavigateTo(49) == NavigateResult::Back && menu.NavigateTo(7) == NavigateResult::Invalid,
          "Repeated automatic back stops at role root");

    struct FlagCase { const char* value; bool back; };
    for (const auto& item : {FlagCase{"O", true}, FlagCase{"o", true}, FlagCase{"True", true},
         FlagCase{"true", true}, FlagCase{"TRUE", true}, FlagCase{" \tTrUe\r\n ", true},
         FlagCase{"X", false}, FlagCase{"False", false}, FlagCase{"true-ish", false},
         FlagCase{"1", false}, FlagCase{"", false}, FlagCase{nullptr, false}})
    {
        const std::string attribute = item.value ? std::string(" backBtn=\"") + item.value + "\"" : "";
        const std::string source = "<Service><User><RoleBtn pos=\"1\"><FuncBtn pos=\"1\">"
            "<FuncBtn pos=\"2\"" + attribute + "/></FuncBtn></RoleBtn></User></Service>";
        xml.Write(source.c_str());
        Check(menu.LoadXml(xml.Path()) && menu.SetCurPos(1)
              && menu.NavigateTo(1) == NavigateResult::Entered, "Reset boolean flag fixture");
        Check(menu.NavigateTo(2) == (item.back ? NavigateResult::Back : NavigateResult::Leaf),
              "backBtn text normalization and absent/false values");
        Check(menu.GetCurDepthFuncBtnInfo().front().depth == (item.back ? 0u : 1u),
              "Flag controls resulting depth");
    }
}
}

namespace
{
void RunAutomaticPrinting()
{
    using namespace softkey;
    SoftkeyMenu menu;
    {
        Capture out(std::wcout);
        Check(menu.NavigateTo(1) == NavigateResult::Invalid, "Unloaded activation fails");
        Check(out.text.str() == L"No role selected. Call SetCurPos(rolePos).\n",
              "Unloaded NavigateTo prints status exactly once");
    }
    TempXml xml;
    xml.Write(u8R"xml(<Service><User><RoleBtn name="기본" pos="1">
      <FuncBtn name="메뉴" pos="1">
        <FuncBtn name="문서" pos="1" /><FuncBtn name="상위" pos="49" backBtn="True" />
      </FuncBtn>
      <FuncBtn name="중복 A" pos="5" /><FuncBtn name="중복 B" pos="5" />
      <FuncBtn name="설정" pos="7" /><FuncBtn name="상위" pos="49" backBtn="O" />
    </RoleBtn><RoleBtn name="빈 역할" pos="2" /></User></Service>)xml");
    Check(menu.LoadXml(xml.Path()) && menu.SetCurPos(1), "Load automatic-output fixture");
    const auto checkOutput = [&](int pos, NavigateResult expected,
                                 const wchar_t* page, const wchar_t* marker)
    {
        Capture out(std::wcout);
        Check(menu.NavigateTo(pos) == expected, "Automatic print preserves navigation result");
        const auto text = out.text.str();
        Check(text.find(page) == 0, "Print reflects resulting path and depth");
        Check(text.find(L"Path: ", 1) == std::wstring::npos, "Exactly one page per NavigateTo call");
        Check(text.find(marker) != std::wstring::npos, "Print reflects resulting selection/content");
    };
    checkOutput(1, NavigateResult::Entered, L"Path: 기본 > 메뉴\nDepth: 1\n", L"  pos=1 [0,0] 문서");
    checkOutput(1, NavigateResult::Leaf, L"Path: 기본 > 메뉴\nDepth: 1\n", L"* pos=1 [0,0] 문서");
    checkOutput(0, NavigateResult::Invalid, L"Path: 기본 > 메뉴\nDepth: 1\n", L"* pos=1 [0,0] 문서");
    checkOutput(49, NavigateResult::Back, L"Path: 기본\nDepth: 0\n", L"* pos=1 [0,0] 메뉴");
    checkOutput(49, NavigateResult::Invalid, L"Path: 기본\nDepth: 0\n", L"* pos=1 [0,0] 메뉴");
    checkOutput(7, NavigateResult::Leaf, L"Path: 기본\nDepth: 0\n", L"* pos=7 [0,6] 설정");
    checkOutput(5, NavigateResult::Invalid, L"Path: 기본\nDepth: 0\n", L"[duplicate pos: navigation disabled]");
    checkOutput(50, NavigateResult::Invalid, L"Path: 기본\nDepth: 0\n", L"* pos=7 [0,6] 설정");
    Check(menu.SetCurPos(2), "Select empty role");
    checkOutput(1, NavigateResult::Invalid, L"Path: 빈 역할\nDepth: 0\n", L"(No displayable function buttons)");
}
}

int main()
{
    try
    {
        {
            Capture quiet(std::wcout);
            Run();
            RunBackNavigation();
            RunAutomaticPrinting();
        }
        std::cout << "PASS: six-method API, XML/UTF-8 paths, nested navigation, backBtn routing, automatic page output, snapshots, errors and COM lifetime\n";
        return 0;
    }
    catch (const std::exception& error)
    {
        std::cerr << "FAIL: " << error.what() << '\n';
        return 1;
    }
}
