# Технический стек

## Обзор архитектуры

```
[Пользователь]
     ↓
[Фронтенд] → Next.js / React
     ↓ API-запрос
[Бэкенд] → Node.js (Express) или Python (FastAPI)
     ↓ Anthropic SDK
[Claude API] → claude-sonnet-4-6
     ↓
[База данных] → PostgreSQL (пользователи, история)
     ↓
[Хранилище] → S3 / Cloudflare R2 (документы)
```

## Стек по слоям

### Фронтенд
- **Фреймворк:** Next.js 14 (App Router)
- **UI:** Tailwind CSS + shadcn/ui
- **Формы:** React Hook Form + Zod (валидация)
- **Аутентификация:** NextAuth.js

### Бэкенд
- **Runtime:** Node.js или Python
- **Фреймворк:** Express / FastAPI
- **Claude интеграция:** `@anthropic-ai/sdk` (Node) или `anthropic` (Python)
- **Кэширование промптов:** `cache_control: {"type": "ephemeral"}`

Подробнее → [[../product/api-integration]]

### База данных
- **БД:** PostgreSQL (через Supabase или Railway)
- **ORM:** Prisma (Node) / SQLAlchemy (Python)
- **Таблицы:** users, generations, subscriptions

### Инфраструктура
- **Хостинг:** Vercel (фронт) + Railway / Render (бэк)
- **Домен:** нейропедсовет.рф или neuropedsоvet.ru
- **Email:** Resend или Postmark (транзакционные письма)
- **Аналитика:** PostHog (продуктовая аналитика)
- **Мониторинг:** Sentry (ошибки)

### Платежи
- **Провайдер:** ЮКасса (Yookassa) — российские карты и СБП
- **Webhook:** Обновление статуса подписки через бэкенд

### Генерация документов
- **DOCX:** `docx` (npm) или `python-docx`
- **PDF:** `@react-pdf/renderer` или Puppeteer

## Решения по безопасности

- API-ключ Claude только на сервере (никогда в браузере)
- Rate limiting: не более 10 генераций в час с одного IP
- Персональные данные не логируются
- HTTPS везде

## Связанные узлы

- [[roadmap]] — когда что разрабатываем
- [[../product/api-integration]] — детали интеграции с Claude
- [[../finance/metrics]] — стоимость API и инфраструктуры
- [[../INDEX]] — карта всего проекта
