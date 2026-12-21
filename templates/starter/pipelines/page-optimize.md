---
id: page-optimize
name: Оптимизация страницы
description: Замеры, план, оптимизация, повторные замеры, ревью и PR.
when: пользователь просит ускорить, оптимизировать или облегчить существующую страницу
rules: [org, frontend, git]
steps:
  - id: audit
    name: Замеры до
    agent: analyst
    matrix: [bundle, render, network]
    repo: erp/sep_erp_client
  - id: plan
    name: План оптимизации
    agent: architect
    needs: [audit]
  - id: implement
    name: Оптимизация
    agent: frontend-dev
    needs: [plan]
    repo: erp/sep_erp_client
  - id: measure
    name: Замеры после
    agent: qa
    needs: [audit, implement]
  - id: review
    name: Ревью
    agent: reviewer
    needs: [measure]
  - id: pr
    name: Открытие PR
    agent: release
    needs: [review]
---

## audit

- Сними базовые замеры: размер бандла, время отрисовки, сетевые запросы.
- Найди самые дорогие места и запиши их с цифрами.
- Без базовых замеров оптимизация не начинается.

## plan

- Составь план: что меняем, какой эффект ожидаем, чем рискуем.
- Расположи изменения по соотношению эффекта и риска.

## implement

- Внеси изменения по плану.
- Не меняй поведение страницы, если это не согласовано.

## measure

- Повтори те же замеры, что и на шаге `audit`.
- Сравни с базой и зафиксируй разницу; без улучшения шаг — `failure`.

## review

- Проверь diff независимо от исполнителя: нет ли регрессий и потери читаемости.
- Блокирующие находки возвращают шаг на доработку.

## pr

- Открой PR с таблицей «было → стало» и описанием проверок.
- Оставь ссылку на PR в результате шага.
