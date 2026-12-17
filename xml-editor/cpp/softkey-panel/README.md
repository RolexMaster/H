# SoftkeyMenu C++ v12.2

`template.xml`과 `UserSKP.xml`을 함께 읽고 `ApplyServiceVisibility()`를 호출하면, 이후 기존 조회 함수들이 선택한 서비스에 맞는 `visible`을 반환합니다.

```cpp
#include "SoftkeyMenu.h"

softkey::SoftkeyMenu menu;
if (!menu.LoadXml("template.xml", "UserSKP.xml")) return;
if (!menu.ApplyServiceVisibility({10})) return;

// 이후 기존 API를 그대로 사용합니다.
auto roles = menu.GetRoleBtnInfo();
auto pages = menu.GetAllPageInfo();
if (!menu.SetCurPos(1)) return;
auto buttons = menu.GetCurDepthFuncBtnInfo();
// roles/pages/buttons의 visible이 "O"인 항목을 화면에 표시합니다.
```

인자는 `const std::vector<int>&`, 반환값은 성공 여부를 나타내는 `bool`입니다. `{10, 20}`을 전달하면 두 서비스에 포함된 역할·버튼의 합집합을 `O`, 나머지는 `X`로 적용합니다. 다음 호출에 `{20}`을 전달하면 10번에만 있던 버튼은 다시 `X`가 됩니다. 빈 목록 `{}`은 모두 `X`로 적용합니다. 중복 번호는 한 번만 처리합니다.

`GetRoleBtnInfo()`와 `GetCurDepthFuncBtnInfo()`의 두 오버로드, `GetFuncBtnInfoByPath()`, `GetAllPageInfo()`에서 `visible`과 `attributes["visible"]`이 같은 적용값을 반환합니다. `PrintCurDepthButtons()`에도 적용값이 출력됩니다. 조회 목록의 구조와 위치는 유지되며, 화면의 기존 표시 로직에서 `visible`을 사용하면 됩니다.

서비스를 바꾼 뒤에는 조회 함수를 다시 호출해 화면을 갱신하세요. 이미 반환받은 구조체·벡터는 독립적인 값이므로 자동으로 바뀌지 않습니다. 역할·현재 페이지·선택 상태, 페이지 인덱스, `targetPath`와 뒤로가기 동작은 유지됩니다. 표시 상태는 탐색 호출 자체를 차단하는 기능이 아닙니다.

없는 서비스 번호나 대응 불가능한 버튼이 하나라도 있으면 `false`를 반환하고 이전 표시 상태를 그대로 유지합니다. 유효한 부분만 적용하는 일은 없습니다. 상세 원인이 필요한 경우에만 두 번째 인자를 전달합니다.

```cpp
softkey::ServiceVisibilityDiagnostics diagnostics;
if (!menu.ApplyServiceVisibility({10, 20}, &diagnostics)) {
    // diagnostics.error: 두 파일을 함께 로드하지 않음
    // diagnostics.missingServiceIds: 없는 서비스 번호 (int)
    // diagnostics.issues: 이름 누락, 대응 실패, 중복 이름의 후보
    return;
}
```

진단 객체는 매 호출마다 새 결과로 교체됩니다. 성공하면 비워집니다. 파일의 XML은 변경하지 않으며, 표시 상태만 메모리에 적용합니다. `LoadXml()`이 성공하면 원본 XML의 표시 상태로 초기화되므로 서비스를 다시 적용하세요. 로드 실패 시에는 이전 데이터·표시·탐색 상태를 모두 유지합니다. 단일 파일 로드는 기존 방식으로 사용 가능하지만, 서비스 적용에는 두 파일을 함께 로드해야 합니다.

서비스 번호는 XML에서도 정수로 비교하므로 `id="007"`과 `id="7"`은 같은 번호입니다. 동일 번호의 그룹은 합쳐집니다. XML 번호는 0..INT_MAX 범위의 숫자여야 하며 누락·문자·공백·범위 초과는 로드 실패로 처리합니다.

버튼은 역할명과 부모·자식의 `name` 경로로 대응합니다. 대소문자와 공백을 그대로 구분하며 UserSKP에 `pos`가 없어도 계산합니다. 역할 바로 아래에 적힌 버튼이 중간 경로를 생략했으면, 정확한 경로를 우선하고 같은 역할 안에서 이름이 유일한 경우에만 생략된 경로를 찾습니다. 모호한 이름은 임의로 선택하지 않습니다. UserSKP에 명시된 역할·버튼만 `O`로 적용하며, 생략된 부모나 하위 버튼을 자동으로 `O`로 바꾸지 않습니다.

v12.1의 `BuildServiceVisibilityPreview()`와 미리보기 결과 타입은 제거했습니다. 호출부를 `if (!menu.ApplyServiceVisibility({10})) return;`으로 바꾸면 됩니다. 별도의 계산·적용 단계가 필요하지 않습니다.

## 빌드 및 실행

릴리스 ZIP은 C++ 소스, x64 실행 파일, 일반 문서 메뉴 예제 XML, 빌드 및 테스트 스크립트를 포함합니다. `실행.bat`은 서비스 10과 20을 적용한 뒤 기존 조회 API의 결과를 출력합니다.

```bat
bin\softkey_menu_example.exe template.xml UserSKP.xml 10
bin\softkey_menu_example.exe template.xml UserSKP.xml 10 20
```

MSVC v141 x64 개발자 명령 프롬프트에서 `build.bat`으로 빌드하고 `test.bat`으로 회귀 테스트를 실행합니다. 테스트 XML은 패키지의 `build\tests\run`에 생성됩니다. 독립 콘솔 빌드는 `/Y-`와 빈 `stdafx.h`를 사용합니다. MFC 프로젝트에는 라이브러리 소스 4개와 헤더 2개를 추가하고 프로젝트의 `stdafx.h` 설정을 사용하세요. `SoftkeyMenuExample.cpp`는 별도 콘솔 진입점입니다.

문자열과 경로는 Windows ANSI 코드 페이지(`CP_ACP`, 한국어 Windows에서는 보통 CP949)를 사용합니다. XML은 MSXML로 읽으며 코드 페이지로 표현할 수 없는 문자는 로드 실패로 반환합니다. 기존 API와 동일하게 한 스레드에서 사용합니다.
