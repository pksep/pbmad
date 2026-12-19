---
id: erp-tour-audit
name: Аудит туров ERP
description: Покрытие маршрутов и компонентов, проверка подсказок и отчёт с исходниками.
when: Пользователь просит проверить покрытие турами или формулировки подсказок ERP SEP.
rules: [erp-tour]
steps:
  - id: inventory
    name: Маршруты, компоненты и туры
    agent: erp-tour-auditor
    skills: [erp-tour]
  - id: audit
    name: Покрытие и формулировки
    agent: erp-tour-auditor
    needs: [inventory]
  - id: review
    name: Проверка маршрутов, исходников и меню
    agent: erp-tour-auditor
    needs: [audit]
    matrix: [router, sources, menu, browser]
  - id: report
    name: Отчёт и метрики
    agent: erp-tour-auditor
    needs: [review]
---

Запустите `pbmad tour audit --client <путь-к-sep_erp_client>`. PBMAD сам обновляет этапы и сохраняет результаты.

## inventory

Используйте фактический Vue Router, экспорты туров и анализ шаблонов. Учитывайте общие туры для вложенных экранов, составные туры и адреса-алиасы.

## audit

Проверяйте обязательные форматы и привязки автоматически. Для условных полей, динамических селекторов, фильтров и точности названий сверяйте находки с кодом и правилами из `rules/erp-tour.md`.

## review

Сверьте маршруты с Vue Router, включая примеры с параметрами, и ссылки на исходники. Проверки меню и показ подсказок в браузере имеют отдельные статусы.

## report

Откройте `report.md` для исправлений, `findings.json` для сопоставления запусков и `metrics.json` для замера времени. Используйте `inventory.json` для разбора пропусков. Подтверждение браузером требует работающего экземпляра ERP и подходящих прав.
