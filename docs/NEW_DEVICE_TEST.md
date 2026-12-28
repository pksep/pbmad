# Проверка PBMAD на новом компьютере

Инструкция проверяет инициализацию проекта, диагностику, разделение локального состояния и перенос конфигурации.

## Требования

- Windows PowerShell
- Git
- Bun версии `1.3.14` или новее

Проверка версии:

```powershell
bun --version
```

## Установка из Git

```powershell
git clone --branch erp-1133 https://github.com/pksep/pbmad.git
cd pbmad
bun install --frozen-lockfile
bun run build
```

Укажите путь к CLI и чистому проекту:

```powershell
$pbmad = "C:\path\to\pbmad\dist\cli.js"
$project = "C:\path\to\test-project"
New-Item -ItemType Directory -Force -Path $project | Out-Null
```

## Чистая инициализация

Мастер запросит имя проекта и список репозиториев. Символ `-` задаёт пустой список.

```powershell
@("Test Project", "-") | bun $pbmad init --interactive --dir $project
```

Проверьте, что появились следующие файлы:

```text
$project\AGENTS.md
$project\.pbmad\manifest.json
$project\.pbmad\state\layout.json
$project\.pbmad\state\.gitignore
```

## Диагностика проекта

```powershell
bun $pbmad doctor --dir $project
bun $pbmad check --dir $project
bun $pbmad list --dir $project
```

Ожидаемый результат `doctor` содержит подключённый блок PBMAD в `AGENTS.md`, найденные каталоги агентов, правил и пайплайнов, а также активный runtime-каталог `.pbmad\state`.

Предупреждения о несуществующих путях репозиториев допустимы, если тестовый проект не содержит связанных checkout’ов. Ошибка версии Bun означает, что нужно установить Bun `1.3.14` или новее.

## Проверка запуска и runtime-состояния

```powershell
bun $pbmad run start general --id smoke --dir $project
bun $pbmad run step smoke work in_progress --context --dir $project
```

Проверьте появление файлов:

```text
$project\.pbmad\state\runs\smoke.json
$project\.pbmad\state\contexts\run-smoke\
```

## Экспорт конфигурации

```powershell
$profile = "C:\path\to\pbmad-profile.json"
bun $pbmad config export $profile --dir $project
```

Bundle должен содержать конфигурацию, агентов, правила, пайплайны, manifest и описание layout. Локальные `runs`, `contexts` и `artifacts` в bundle не входят.

## Импорт на другом компьютере

Создайте второй чистый каталог:

```powershell
$target = "C:\path\to\imported-project"
New-Item -ItemType Directory -Force -Path $target | Out-Null
```

Сначала выполните dry-run:

```powershell
bun $pbmad config import $profile --dir $target --dry-run
```

Dry-run только показывает файлы. Затем выполните импорт:

```powershell
bun $pbmad config import $profile --dir $target
```

После импорта подключите корневой `AGENTS.md` и проверьте шаблоны:

```powershell
bun $pbmad init --dir $target
bun $pbmad doctor --dir $target
```

Bundle намеренно не содержит корневой `AGENTS.md`, поэтому запуск `init` после импорта является обязательным для полного подключения инструкций.

## Проверка конфликтов

Измените любой импортированный файл:

```powershell
Add-Content -LiteralPath "$target\.pbmad\agents\qa.md" -Value "Локальная правка"
```

Повторите импорт без `--force`:

```powershell
bun $pbmad config import $profile --dir $target
```

Команда должна завершиться с кодом `2` и сохранить локальную правку. Для явной замены используйте:

```powershell
bun $pbmad config import $profile --dir $target --force
```

## Упаковка PBMAD для переноса

На компьютере разработчика:

```powershell
cd C:\path\to\pbmad
bun pm pack --destination C:\path\to\transfer
```

На другом компьютере распакуйте архив и запускайте CLI из `package\dist\cli.js`:

```powershell
tar -xzf C:\path\to\transfer\pbmad-0.1.0.tgz -C C:\path\to\unpacked
$pbmad = "C:\path\to\unpacked\package\dist\cli.js"
```

В среде с Bun ниже требуемой версии упаковка может завершиться ошибкой `CouldntReadCurrentDirectory`. Установите Bun `1.3.14` или новее и повторите упаковку.

## Критерии успешной проверки

- `init --interactive` завершился с кодом `0`.
- `.pbmad\manifest.json` и `.pbmad\state\layout.json` существуют.
- `doctor` не сообщает ошибок при подходящей версии Bun и доступных связанных репозиториях.
- запуск `smoke` создал журнал и пакет контекста в `.pbmad\state`.
- export создал bundle.
- import dry-run не создал файлов.
- обычный import создал конфигурацию.
- конфликтный import завершился с кодом `2` без `--force`.
- import с `--force` заменил конфликтующий файл.
