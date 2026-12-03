C++ XML 메뉴 탐색 코드 — 배포 v1 (2026-12-03)

소스 위치: cpp/softkey-panel
실제 main 테스트 입력: 전단 지휘관.xml

SoftkeyMenu의 공개 함수는 LoadXml(char*), SetCurPos(int rolePos),
NavigateTo(int funcPos), NavigateBack(), PrintCurDepthButtons(),
GetCurDepthFuncBtnInfo()입니다. 상세 설명은 cpp/softkey-panel/README.txt를 보세요.

SetCurPos는 역할 번호 한 개만 받으며 해당 역할의 첫 뎁스를 엽니다.
NavigateTo는 현재 뎁스의 버튼 번호를 처리합니다. 자식이 있으면 하위로 들어가고,
backBtn=True/O이면 상위로 돌아갑니다. 자식이 없는 일반 버튼은 뎁스를 유지하고
Leaf를 반환합니다. 버튼 선택 표시와 호출 후 콘솔 자동 출력은 포함되어 있습니다.

소스 빌드
MSVC v141 및 Windows SDK가 있는 개발자 명령 프롬프트에서
cpp\softkey-panel\build.bat을 실행하세요. C++14, x64, Release /MD 설정입니다.
Visual Studio IDE 자체는 필수가 아니지만 C++ 컴파일러와 SDK는 필요합니다.
이 ZIP에는 컴파일러/SDK 및 작업 PC의 .build-tools 폴더를 포함하지 않습니다.

빌드된 파일 (ZIP에 포함)
  cpp/softkey-panel/bin/SoftkeyPanel.lib
  cpp/softkey-panel/bin/navigator_tests.exe
  cpp/softkey-panel/bin/softkey_menu_tests.exe
  cpp/softkey-panel/bin/softkey_menu_example.exe
실행 파일은 Windows x64용이며 해당 MSVC /MD 런타임을 사용할 수 있어야 합니다.
기존 프로젝트의 런타임 설정이 다르면 소스를 프로젝트 설정에 맞춰 빌드하세요.

실제 XML main 실행
  cd cpp\softkey-panel
  bin\softkey_menu_example.exe
main은 ../../전단 지휘관.xml만 읽고 원본은 수정하지 않습니다.
역할 21개, 기능 597개, 고유 위치 589회, 중복 위치 거부 4회 검증을 통과했습니다.
원본에 없는 중첩 메뉴와 backBtn 이동은 별도 API 테스트의 임시 XML로 검증했습니다.
main 전체 출력은 cpp/softkey-panel/main-current-xml-run.log에 있습니다.

GitHub 소스 폴더에는 소스·빌드 스크립트·설명·실제 테스트 XML을 올렸습니다.
빌드된 lib/exe와 전체 실행 로그는 릴리스의 이 ZIP에 포함합니다.
웹 XML 편집기 실행 파일은 별도 XML-Editor-Offline-win-x64-v7.zip을 사용하세요.
