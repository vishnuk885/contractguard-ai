# UI/UX Design Guide

- **Typography**: `Plus Jakarta Sans` (display & headings), `DM Sans` (body prose), `JetBrains Mono` (`tabular-nums` for scores, tokens, costs, hashes, and timestamps).
- **Theme System**: Tailwind CSS v4 with `@custom-variant dark (&:where(.dark, .dark *));`, supporting Light, Dark, and System modes.
- **Layout**: Collapsible 248px sidebar + 3-zone top header (`Breadcrumbs` + `Theme Toggle` + `Upload Contract` CTA) + 1440px responsive main container.
- **Data States**: Every screen handles loading skeletons, empty states with actions, error banners, confirmation dialogs, and toast notifications.
