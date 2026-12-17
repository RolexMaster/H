# SoftkeyMenu C++ v12.1

`template.xml`과 `UserSKP.xml`을 함께 읽고, 선택한 서비스 번호에 해당하는 버튼의 표시 상태를 계산합니다.

```cpp
#include "SoftkeyMenu.h"

softkey::SoftkeyMenu menu;
if (!menu.LoadXml("template.xml", "UserSKP.xml")) return;

auto preview = menu.BuildServiceVisibilityPreview({10});
if (!preview.ok()) {
    // error: 두 파일을 함께 로드하지 않음
    // missingServiceIds: UserSKP에 없는 서비스 번호
    // issues: 이름 누락, 템플릿에 없는 버튼, 중복 이름으로 대응 불가능
    return;
}
for (const auto& button : preview.buttons) {
    // button.visible: 선택한 서비스에 포함되면 "O", 나머지는 "X"
    // button.namePath: 역할명부터 버튼까지의 전체 이름 경로
    // button.path: 같은 경로의 pos 목록
    // 이 결과로 해당 화면의 버튼 표시 상태를 갱신합니다.
}
```

인자는 `const std::vector<int>&`입니다. 여러 서비스는 `BuildServiceVisibilityPreview({10, 20})`으로 전달합니다. 두 서비스의 버튼을 합쳐서 `O`로 반환합니다. 다음 호출에 `{20}`만 전달하면 10번에만 있던 버튼은 다시 `X`가 됩니다. 빈 목록은 모두 `X`이며, 같은 번호를 여러 번 넘겨도 한 번만 처리합니다. XML의 `id="007"`과 `id="7"`은 모두 서비스 번호 7로 취급합니다. 같은 서비스 번호의 그룹은 합칩니다.

XML 서비스 번호는 0부터 `INT_MAX`까지의 10진수 숫자로 읽습니다. 번호가 없거나 숫자 이외의 문자가 있거나 범위를 넘으면 두 파일의 로드를 실패 처리하고 이전 상태를 유지합니다. `missingServiceIds`와 `issues[].serviceId`도 `int`를 사용합니다. 음수 등 존재하지 않는 번호를 미리보기에 전달하면 `missingServiceIds`에 반환합니다.

반환값은 템플릿의 `RoleBtn`과 `FuncBtn`을 XML 순서대로 담은 독립적인 미리보기입니다. 원본 파일, 기존 조회 함수의 속성값, 현재 역할·페이지·선택 상태는 바뀌지 않습니다. 화면에는 `preview.buttons`의 결과를 적용해야 합니다.

버튼은 역할명과 부모·자식의 `name` 경로로 대응합니다. 대소문자와 공백을 그대로 구분하며, UserSKP의 `pos`가 없어도 계산합니다. UserSKP에서 역할 바로 아래에 적힌 버튼이 중간 경로를 생략한 경우에는 같은 역할 안에서 이름이 하나인 경우에만 대응합니다. 정확한 경로에 해당하는 버튼을 우선합니다. 같은 이름의 후보가 여러 개이면 임의로 선택하지 않고 `issues`에 후보 노드 ID를 반환합니다.

UserSKP에 명시된 역할·버튼만 `O`가 됩니다. 자식이나 생략된 부모를 자동으로 `O`로 바꾸지 않습니다. 문제가 있는 서비스나 버튼이 포함되면 가능한 부분의 결과와 진단을 함께 반환하므로, 전체가 일치해야 하는 화면은 `preview.ok()`를 먼저 확인하세요.

`node`와 `parentButton`은 현재 템플릿의 요소 ID입니다. `parentButton`은 중간 그룹 태그를 건너뛴 가까운 버튼 부모이며, 역할의 부모는 `NoNode`입니다. `path`는 계층을 보존하지만 누락되거나 유효 범위를 벗어난 `pos`는 0입니다. 기존 탐색 API에 이 경로를 전달하려면 유효하고 중복되지 않은 직접 자식 위치인지 확인해야 합니다. 노드 ID와 미리보기는 재로드 후 다시 구하세요.

두 파일과 대응 인덱스는 로드 성공 시 함께 교체됩니다. 로드에 실패하면 이전 데이터와 탐색 상태를 유지합니다. 단일 파일용 `LoadXml(char*)`을 성공적으로 호출하면 이전 UserSKP와 서비스 인덱스는 비워집니다. 이후 미리보기를 사용하려면 두 파일을 다시 함께 읽어야 합니다.

## 빌드 및 실행

릴리스 ZIP은 C++ 소스, x64 실행 파일, 일반 문서 메뉴 예제 XML, 빌드 및 테스트 스크립트를 포함합니다. `실행.bat`을 실행하면 예제 서비스 10과 20의 합집합을 출력합니다. 직접 실행할 때는 다음과 같이 전달합니다.

```bat
bin\softkey_menu_example.exe template.xml UserSKP.xml 10
bin\softkey_menu_example.exe template.xml UserSKP.xml 10 20
```

MSVC v141 x64 개발자 명령 프롬프트에서 `build.bat`으로 빌드하고 `test.bat`으로 회귀 테스트를 실행합니다. 테스트 XML은 패키지의 `build\tests\run`에 생성됩니다. 독립 콘솔 빌드는 `/Y-`와 빈 `stdafx.h`를 사용합니다. MFC 프로젝트에는 라이브러리 소스 4개와 헤더 2개를 추가하고 프로젝트의 `stdafx.h` 설정을 사용하세요. `SoftkeyMenuExample.cpp`는 별도의 콘솔 진입점입니다.

문자열과 경로는 Windows ANSI 코드 페이지(`CP_ACP`, 한국어 Windows에서는 보통 CP949)를 사용합니다. XML은 MSXML로 읽으며, 코드 페이지로 표현할 수 없는 문자는 로드 실패로 반환합니다. 기존 API와 동일하게 한 스레드에서 사용합니다.
