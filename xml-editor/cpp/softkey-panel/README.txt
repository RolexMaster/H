소프트키판넬 탐색·버튼 배치 — VS2017 C++14

메인에서 사용하는 공개 API: SoftkeyMenu

SoftkeyMenu.h를 포함하고 softkey::SoftkeyMenu 객체를 만들면 됩니다.
공개 함수는 아래 6개이며, 파일 읽기 보조 함수·pos 검색·내부 Navigator는 private입니다.
메인에서 COM 초기화나 NodeId 관리를 할 필요가 없습니다. 같은 객체는 한 스레드에서 사용하세요.

  bool LoadXml(char* path);
  bool SetCurPos(int rolePos);
  NavigateResult NavigateTo(int funcPos);
  bool NavigateBack();
  void PrintCurDepthButtons() const;
  std::vector<FuncBtnInfo> GetCurDepthFuncBtnInfo() const;

1. LoadXml(char*)
   UTF-8 경로의 XML을 읽습니다. 전달한 문자열은 수정하거나 보관하지 않습니다.
   char path[] = u8"C:\\menus\\기본.xml"; 처럼 배열을 만들어 전달하세요.
   ANSI/CP949 경로를 사용하던 프로젝트에서는 호출 전에 경로를 UTF-8로 변환하세요.
   경로 문자열의 인코딩과 XML 파일 자체의 인코딩은 별개이며, XML 해석은 MSXML이 담당합니다.
   성공하면 true를 반환하고 역할·기능 선택을 초기화합니다. 먼저 SetCurPos를 호출하세요.
   파일·XML·경로 오류는 false를 반환하고 std::wcerr에 이유를 출력합니다.
   실패할 때는 기존 XML, 현재 뎁스, 선택이 모두 유지됩니다.
   기존 COM 초기화 환경이 있으면 유지하고, 필요한 초기화/해제는 내부에서 처리합니다.

2. SetCurPos(rolePos)
   User 바로 아래에서 pos가 rolePos인 RoleBtn을 찾습니다.
   해당 역할의 첫 뎁스로 이동하고 기존 기능 버튼 선택을 초기화합니다.
   같은 역할을 다시 지정해도 첫 뎁스로 돌아갑니다.
   두 번째 인자와 기능 버튼을 미리 선택만 하는 기능은 없습니다.
   기능 버튼 클릭은 NavigateTo(funcPos)로 처리합니다.
   rolePos는 XML의 양의 정수 pos를 사용하므로 15~21 같은 역할도 선택할 수 있습니다.
   기존 Win32 어댑터의 14칸 역할 배치 제한은 이 메인 API의 역할 선택에는 적용하지 않습니다.
   없는 역할, 잘못된 번호, 동일 pos의 역할이 여러 개인 경우 false이며 상태는 유지됩니다.

3. NavigateTo(funcPos)
   현재 표시된 부모 바로 아래의 FuncBtn만 검색합니다. 전체 트리를 pos로 검색하지 않습니다.
   호출할 때마다 처리 후의 현재 버튼 목록을 콘솔에 한 번 자동 출력합니다.
   하위 진입, 일반 버튼 선택, backBtn 복귀뿐 아니라 Invalid일 때도 현재 상태를 출력합니다.
   따라서 호출 직후 PrintCurDepthButtons()를 따로 호출할 필요가 없습니다.
   찾은 버튼의 backBtn이 참이면 내부에서 NavigateBack()을 호출해 한 뎁스 위로 이동합니다.
   참 표기는 O 또는 True입니다. 대소문자를 구분하지 않고 앞뒤 공백을 무시합니다.
   X, False, 누락, 빈 값 및 그 외 문자열은 거짓으로 취급합니다.
   backBtn 판정이 우선이므로 자식이 있는 상위 버튼도 하위 진입 대신 뒤로 이동합니다.
   반환값은 softkey::NavigateResult입니다.
     Back:    backBtn이 참인 버튼을 눌러 한 뎁스 위로 이동했습니다.
     Entered: 직계 FuncBtn 자식이 있어 하위 뎁스로 이동했습니다.
     Leaf:    자식이 없어 버튼만 선택했습니다. 현재 뎁스는 그대로입니다.
     Invalid: 역할 미선택, 없는 위치, 범위 밖, 중복 위치 등으로 상태를 바꾸지 않았습니다.
   역할 첫 뎁스에서 상위 버튼을 누르면 Invalid를 반환하고 현재 선택과 뎁스를 유지합니다.
   같은 pos가 다른 뎁스에 있는 것은 정상입니다. 현재 부모 안에서만 중복을 판단합니다.

4. NavigateBack()
   한 뎁스 위로 이동하고 방금 나온 메뉴 버튼을 선택합니다.
   역할 첫 뎁스 또는 역할 미선택 상태에서는 false를 반환합니다.
   일반 버튼 클릭은 NavigateTo(pos)만 호출하면 backBtn을 자동 판정합니다.
   이 함수는 기존 공개 API로 유지하며, 메인에서 명시적으로 한 단계 복귀할 때도 사용할 수 있습니다.

5. PrintCurDepthButtons()
   콘솔에 현재 경로, 뎁스, 현재 기능 버튼 목록을 출력합니다.
   목록에는 pos, 행/열, 이름, cmdId, visible, backBtn, 자식 유무, 선택(*)이 표시됩니다.
   역할 미선택과 빈 목록도 표시하며 현재 기능의 잘못된/중복 pos는 경고로 출력합니다.
   함수 자체는 콘솔 설정이나 현재 위치를 변경하지 않습니다.
   한글 콘솔 출력 설정은 SoftkeyMenuExample.cpp를 참고하세요.

6. GetCurDepthFuncBtnInfo()
   현재 뎁스의 유효한 기능 버튼을 pos 오름차순으로 반환합니다. 자손 전체를 반환하지 않습니다.
   반환값은 복사본이므로 메인에서 바꾸거나 XML을 다시 읽어도 내부 데이터와 서로 영향을 주지 않습니다.
   역할 미선택 또는 표시할 기능이 없는 경우 빈 vector를 반환합니다.
   FuncBtnInfo 필드:
     rolePos, pos       : 선택한 역할 번호와 현재 기능 번호
     row, column        : 7x7 기능 영역의 0부터 시작하는 행/열
     depth              : 역할 바로 아래는 0, 한 번 진입하면 1, 다시 진입하면 2
     name               : 버튼 이름. name이 비어 있으면 태그 이름
     cmdId, visible, popupBtn, pwrCtl, sliderBtn, switchBtn, pressed, backBtn
                        : 원래 속성 문자열. 없는 속성은 빈 문자열
     attributes         : 알 수 없는 속성을 포함한 전체 속성 map
     selected           : 현재 선택한 기능인지 여부
     hasChildren        : 직계 FuncBtn 자식이 있는지 여부
     duplicatePos       : 현재 부모 안에 같은 pos가 여러 개 있는지 여부
   cmdId는 큰 숫자나 원래 표기를 보존하도록 문자열로 제공합니다.
   visible=X도 반환합니다. 실제 GUI에서 숨길지 여부는 메인에서 결정하세요.
   중복 pos는 XML 순서로 모두 반환하되 번호만으로 선택/이동하는 요청은 실패합니다.
   pos 누락/비정수/범위 밖 요소는 목록에서 제외하며 PrintCurDepthButtons에서 확인할 수 있습니다.
   backBtn은 원래 속성값으로 제공하며, 클릭 시 NavigateTo(pos)가 이 값을 읽어 자동 복귀합니다.
   메인에서 상위 버튼을 따로 분기하지 않아도 됩니다. linkRoleName은 탐색에 사용하지 않습니다.

메인 호출 예제 (전단 지휘관.xml 기준)

  #include "SoftkeyMenu.h"

  softkey::SoftkeyMenu menu;
  char path[] = u8"../../전단 지휘관.xml";
  if (!menu.LoadXml(path)) return 1;
  if (!menu.SetCurPos(1)) return 1; // 기본 역할의 첫 뎁스
  menu.PrintCurDepthButtons();

  auto result = menu.NavigateTo(1);    // 현재 실제 XML에서는 Leaf 반환, depth=0 자동 출력
  auto buttons = menu.GetCurDepthFuncBtnInfo();
  for (const auto& button : buttons) {
      // 기존 UI의 (button.row, button.column)에 button.name을 표시합니다.
  }

SoftkeyMenuExample.cpp의 main은 전단 지휘관.xml을 읽는 실제 파일 테스트입니다.
역할 1~21의 버튼 수·속성·좌표·선택·중복 위치 거부·콘솔 출력·재로드를 확인합니다.
버튼 수 등 예상값은 현재 원본 기준이므로 XML 구조를 바꾸면 테스트 예상값도 갱신하세요.
현재 원본은 중첩 FuncBtn과 backBtn 속성이 없으므로 모든 정상 선택은 depth=0의 Leaf입니다.
이 main에서는 sample.xml을 읽지 않습니다.
bin/softkey_menu_example.exe는 cpp/softkey-panel 폴더에서 실행하세요.

이 API를 기존 프로젝트에 추가할 소스
  SoftkeyNavigator.cpp, MsxmlLoader.cpp, SoftkeyMenu.cpp, SoftkeyMenuWin32.cpp
헤더 SoftkeyNavigator.h, SoftkeyMenu.h도 함께 둡니다. C++14 및 /utf-8로 컴파일합니다.
SoftkeyMenuExample.cpp의 main은 예제용이므로 기존 main이 있는 프로젝트에는 추가하지 마세요.
GetCurDepthFuncBtnInfo로 기존 화면에 연결하면 Win32SoftkeyPanel.cpp는 필요하지 않습니다.

검증 코드
  SoftkeyMenuTests.cpp는 실제 MSXML로 임시 XML을 읽고 6개 API를 검사합니다.
  UTF-8 한글 경로, 역할 전환·같은 역할 재지정 시 첫 뎁스 복귀, 다단계 이동/복귀, 중복·잘못된 위치,
  실패 시 상태 보존, 속성 반환, 콘솔 출력, 복사본 수명, 다시 로드 및 기존 COM 환경을 검사합니다.
  backBtn 자동 복귀, 참/거짓 표기, 최상위 복귀 제한, 중복 pos 및 하위 진입보다 복귀 우선도 검사합니다.
  NavigateTo 호출별 자동 출력도 검사하며, 이동 후 경로·뎁스·선택 및 한 번만 출력되는지 확인합니다.
  build.bat은 기존 Navigator 테스트와 이 API 테스트를 실행하고 라이브러리와 main 예제를 만듭니다.
  2026-12-03: MSVC v141 19.16.27054 / Windows SDK 10.0.19041.0으로 x64 빌드와 실행을 확인했습니다.
  기존 Navigator 테스트, 새 6개 API 및 backBtn 테스트, 콘솔 main 예제가 모두 성공했습니다.
  빌드 출력은 build-v141-x64.log, 현재 main 실행 전체 출력은 main-current-xml-run.log에 있습니다.
  SoftkeyMenuExample.cpp의 main은 전단 지휘관.xml의 전체 역할과 버튼을 테스트합니다.
  역할 21개/기능 597개, 고유 위치 선택 589회 및 중복 위치 거부 4회를 통과했고,
  NavigateTo 593회에 대한 자동 출력과 역할별 최초 목록 21회를 합쳐 페이지 614회가 출력되었습니다.
  원본 XML의 SHA256은 변경되지 않았습니다.

Windows 구현 참고
  UTF-8 경로 변환:
  https://learn.microsoft.com/en-us/windows/win32/api/stringapiset/nf-stringapiset-multibytetowidechar
  COM 초기화/해제:
  https://learn.microsoft.com/en-us/windows/win32/api/combaseapi/nf-combaseapi-coinitializeex

기존 Win32/MFC 어댑터 API (별도 선택 사항)

아래는 기존 Navigator와 Win32SoftkeyPanel을 직접 연결하는 방식입니다.
위의 6개 함수 API와는 별도의 사용 방식이며, 각 객체의 탐색 상태는 독립적입니다.
기존 Win32/MFC 화면에 붙일 코드로, 별도 실행 창을 만드는 프로그램은 아닙니다.

동작
1. XML을 한 번 읽어 요소 ID, 부모 ID, 자식 ID, 태그, 속성을 보관합니다.
2. User 바로 아래 RoleBtn을 2열×7행 역할 영역에 표시합니다.
3. 역할을 선택하면 그 RoleBtn의 바로 아래 FuncBtn을 7열×7행 기능 영역에 표시합니다.
4. 하위 FuncBtn이 있는 버튼을 누르면 현재 부모를 그 버튼으로 바꾸고 하위 페이지를 표시합니다.
5. 상위를 누르면 부모 페이지로 돌아가고, 방금 나온 메뉴 버튼을 선택합니다.
6. 자식이 없는 버튼은 선택 결과만 반환합니다. 실제 기능 호출은 호출하는 프로그램에서 정합니다.

파일
- SoftkeyNavigator.h/.cpp: 화면과 독립적인 XML 요소 모델, 선택, 하위/상위 탐색, pos 배치
- SoftkeyMenu.h/.cpp, SoftkeyMenuWin32.cpp: 메인용 6개 공개 함수 및 내부 파일 로드
- SoftkeyMenuExample.cpp: 전단 지휘관.xml을 읽고 6개 함수를 검사하는 콘솔 main
- SoftkeyMenuTests.cpp: 실제 XML 로드와 메인용 API 테스트
- MsxmlLoader.cpp: Windows MSXML 6.0으로 XML 읽기. 로드가 끝나면 COM 객체는 모두 해제됩니다.
- Win32SoftkeyPanel.h/.cpp: 기존 HWND 위에 버튼을 생성하고 클릭을 탐색 로직에 연결하는 어댑터
- NavigatorTests.cpp: 순수 탐색·배치 로직 테스트
- sample.xml: 기본 → 문서관리 → 최근 문서 → 문서 A/B의 다단계 탐색 예제
- build.bat: 테스트 빌드/실행 및 정적 라이브러리 생성

별도 중첩 구조 예시 (현재 main에서는 읽지 않음)
sample.xml을 불러오면 역할 영역에 기본/도움말이 표시됩니다.
기본을 누르면 기능 영역 pos=1에 문서관리, pos=7에 설정이 표시됩니다.
문서관리 → 최근 문서를 누르면 문서 A/B가 나타납니다.
상위를 두 번 누르면 기본 역할의 첫 페이지로 돌아갑니다.

기존 프로젝트에 적용
1. SoftkeyNavigator.cpp, MsxmlLoader.cpp를 프로젝트에 추가합니다.
2. Win32/MFC 기본 버튼을 바로 표시하려면 Win32SoftkeyPanel.cpp도 추가합니다.
3. 기존 화면의 수명 동안 Navigator와 Win32SoftkeyPanel을 유지합니다.
   Navigator를 먼저 선언해야 마지막에 소멸되어 어댑터보다 오래 유지됩니다.

   softkey::Navigator navigator{softkey::Document{}};
   softkey::Win32SoftkeyPanel panel{navigator};

4. UI 스레드의 COM 초기화 후 XML을 읽습니다. 이미 MFC 등에서 초기화했다면 그 환경을 사용하세요.
   직접 CoInitializeEx를 호출했다면 성공한 호출마다 수명 끝에 CoUninitialize를 짝지어 호출합니다.

   softkey::Document document;
   std::wstring error;
   if (!softkey::LoadXmlFile(L"template.xml", document, error)) {
       MessageBoxW(host, error.c_str(), L"XML 읽기 실패", MB_ICONERROR);
       return;
   }
   navigator.Reset(std::move(document));

5. 기존 창의 클라이언트 좌표로 영역을 지정합니다. 아래 좌표는 예시입니다.
   역할 영역의 오른쪽에 기능 영역을 둡니다. 영역 높이는 모두 7행으로 나눠집니다.
   upButton, downButton, pathLabel은 기존 컨트롤의 HWND이며 생략할 수 있습니다.
   MFC에서는 host에 GetSafeHwnd(), 버튼에는 해당 CWnd의 GetSafeHwnd()를 전달합니다.

   RECT roleArea = {20, 80, 200, 640};
   RECT functionArea = {220, 80, 850, 640};
   panel.Attach(host, roleArea, functionArea, upButton, downButton, pathLabel);
   if (!panel.Refresh()) { /* 버튼 생성 실패 처리 */ }

6. host의 WM_COMMAND에서 다음과 같이 전달합니다.

   case WM_COMMAND:
       if (panel.OnCommand(wParam, lParam)) return 0;
       break;

   MFC의 BOOL OnCommand(WPARAM wParam, LPARAM lParam)에서는:
   if (panel.OnCommand(wParam, lParam)) return TRUE;
   return CDialogEx::OnCommand(wParam, lParam);

7. 선택 결과는 콜백으로 받습니다. cmdId 등은 문자열 그대로 읽어 필요한 처리를 붙이세요.

   panel.onSelectionChanged = [&](softkey::NodeId id) {
       // 메인 트리/표의 해당 요소 선택 표시 등을 동기화합니다.
   };
   panel.onLeafSelected = [&](softkey::NodeId id) {
       const auto* node = navigator.Xml().Get(id);
       const std::wstring cmdId = node->Attribute(L"cmdId");
       // 여기서 기존 프로그램의 선택 이벤트로 전달합니다.
   };

8. 메인 트리/표에서 선택했을 때는 아래 두 줄로 판넬도 따라가게 합니다.
   navigator.SelectNode(selectedElementId);
   panel.Refresh();
   판넬의 onSelectionChanged로 트리 선택 표시를 바꿀 때는 트리의 선택 이벤트를 잠시 억제하세요.
   그 이벤트가 다시 SelectNode를 호출하면 막 진입한 하위 메뉴가 부모 페이지로 돌아갈 수 있습니다.

9. 창 크기가 바뀌면 영역을 다시 계산해 panel.Resize(roleArea, functionArea)를 호출합니다.
   창 종료 시 panel.Detach()로 생성한 버튼들을 해제합니다.
   폰트를 전달했다면 어댑터 사용 중에는 해당 HFONT를 유지하세요.

선택만 하고 별도의 하위 버튼으로 들어가려면
panel.enterOnFunctionClick = false;
이 모드에서는 클릭 시 SelectNode, 하위 버튼에서 EnterSelected를 사용합니다.
기본값 true에서는 기능 버튼 클릭으로 하위 페이지에 바로 들어갑니다.

자체 UI 프레임워크를 쓸 때
Win32SoftkeyPanel을 사용하지 않고 navigator.View()의 데이터를 기존 버튼 컨트롤에 연결하면 됩니다.
View의 roles는 14칸, functions는 49칸입니다. 각 Slot의 row/column은 0부터 시작합니다.
각 Slot.items의 text를 버튼 글씨로, node를 클릭 이벤트에 보관할 요소 ID로 사용하세요.
  역할 버튼 클릭: navigator.SelectNode(nodeId)
  기능 버튼 클릭: navigator.ActivateFunction(nodeId)
  상위 클릭: navigator.GoUp()
매번 새 View를 받아 기존 화면을 다시 표시합니다. 예전 깊이의 버튼은 먼저 지우거나 숨깁니다.

배치 규칙
  역할: row=(pos-1)/2, column=(pos-1)%2
  기능: row=(pos-1)/7, column=(pos-1)%7
pos는 부모 안에서의 위치이며 전역 요소 ID가 아닙니다. 클릭 대상을 이름이나 pos로 다시 찾지 않습니다.
같은 pos의 버튼은 Slot.items에 여러 개 보관합니다. Win32 어댑터는 해당 칸을 세로로 나눠 표시합니다.
빈 칸은 번호만 있는 비활성 버튼입니다. pos가 없거나 범위 밖이면 표시에서 제외하고 View.issues에 기록합니다.
역할 버튼/기능 버튼의 pos 허용 범위는 각각 1~14, 1~49입니다.
visible=X도 웹 편집기의 레이아웃과 동일하게 표시합니다. 모든 XML 속성은 Element.attributes에 보관합니다.
부모·자식 XML 구조로 하위 메뉴를 판정하며 linkRoleName은 탐색에 사용하지 않습니다.
노드 ID는 XML을 다시 불러오면 새로 만들어집니다. 다시 읽은 뒤에는 예전 ID를 버리고 panel.Refresh()를 호출하세요.
트리/표 역시 새 Document의 ID로 다시 연결해야 합니다.

컨트롤과 수명
어댑터는 생성한 버튼만 소유하며 전달한 상위/하위/경로 컨트롤은 해제하지 않습니다.
생성한 버튼 ID는 기본 20000부터 증가합니다. 기존 창과 충돌하면 Attach의 firstControlId를 바꾸세요.
Refresh는 버튼을 다시 생성하므로 외부에서 생성된 버튼 HWND를 보관하지 말고 NodeId를 사용하세요.
역할/기능 영역과 기존 컨트롤이 겹치지 않게 배치하세요. 전체 UI 작업은 같은 UI 스레드에서 수행합니다.

빌드
MSVC v141과 Windows SDK가 설정된 개발자 명령 프롬프트에서 build.bat을 실행합니다.
이 작업 폴더에는 .build-tools 아래에 v141 x64 컴파일러와 SDK를 준비해 두었습니다.
일반 명령 프롬프트에서 cl.exe를 찾지 못하면 build.bat이 그 로컬 도구의 환경 설정을 불러옵니다.
따라서 이 PC에서는 기존 PowerShell에서 cmd /c cpp\softkey-panel\build.bat으로 다시 빌드할 수 있습니다.
이미 개발자 프롬프트의 cl.exe가 있으면 해당 도구를 그대로 사용합니다.
build.bat 자체는 다운로드나 설치를 수행하지 않습니다. 생성되는 lib는 Release /MD 설정입니다.
기존 프로젝트의 런타임 설정이 다르면 소스 파일을 직접 추가하여 같은 설정으로 컴파일하세요.
MFC 프로젝트에서 미리 컴파일된 헤더를 요구하면 이 .cpp 파일들에 대해 /Y-로 끄거나 프로젝트 규칙에 맞춰 적용하세요.
한국어 문자열을 위해 /utf-8을 사용합니다. 별도 XML 라이브러리 다운로드는 필요하지 않습니다.

검증 상태
2026-12-03에 VS2017 IDE 설치 없이 작업 폴더의 v141 도구로 실제 빌드/실행했습니다.
SoftkeyPanel.lib, navigator_tests.exe, softkey_menu_tests.exe, softkey_menu_example.exe를 생성했습니다.
두 테스트 실행 파일과 콘솔 예제가 모두 종료 코드 0으로 성공했습니다.
현재 콘솔 main에서 전단 지휘관.xml의 한글 이름, 버튼 목록, 위치 선택과 중복 거부를 확인했습니다.
다단계 진입과 backBtn 복귀는 SoftkeyMenuTests.cpp의 별도 임시 XML로 검증합니다.
기존 Win32 어댑터도 컴파일했으며 실제 Win32/MFC 화면에 붙이는 작업은 별도로 확인해야 합니다.
MSXML 타입 라이브러리의 기존 Windows 타입 자동 제외(C4192) 경고 2개가 빌드 로그에 남습니다.
현재 폴더의 template.xml에는 RoleBtn 21개(pos=1~21), FuncBtn 597개가 있고 중첩 FuncBtn은 없습니다.
기존 14칸 역할 영역에 맞춰 pos=15~21 역할은 View.issues에 보고합니다.
하위/상위 탐색을 확인하려면 중첩된 sample.xml을 사용하거나 FuncBtn 안에 자식 FuncBtn이 있는 XML을 불러오세요.
build.bat은 기존 탐색 테스트 후 라이브러리를 만들고, 새 API 테스트가 성공하면 main 예제를 빌드합니다.
테스트는 역할 전환, 다단계 진입/복귀, 현재 부모 직계 자식만 표시, 동일 위치 보존,
잘못된 위치 제외, 외부 트리 선택 동기화와 다시 읽기 후 초기화를 확인합니다.

참고: MSXML 속성 순회 API
https://learn.microsoft.com/en-us/previous-versions/windows/desktop/ms757847(v=vs.85)
