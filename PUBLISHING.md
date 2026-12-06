# Publishing checklist (Homey App Store)

Done in the repo:
- [x] SDK v3, English strings, `homey app validate --level publish` passes
- [x] Name = brand name ("SimpliSafe"), one-line description that doesn't repeat the name
- [x] README.txt: two plain-text paragraphs, no Markdown, no URLs, includes the
      "unofficial, not affiliated with SimpliSafe" disclaimer
- [x] .homeychangelog.json for 1.0.0
- [x] brandColor #0E1D38 (white icons are clearly visible on it)
- [x] Credit for simplisafe-python in `contributors` and NOTICE
- [x] No developer Flow cards, no parentheses in Flow titles, no `homey:manager:api` permission

Still needed (owner):
- [ ] `author.name` / `author.email`: the name shown in the store (currently "Local Optimist", no email)
- [ ] `support`: a mailto: or https:// link (currently a placeholder)
- [ ] `source` / `bugs`: fill in once the GitHub repo exists, or remove both if the repo stays private
- [ ] Photos for the store images. Guidelines reject "a single icon on a plain background":
      - App images (250x175, 500x350, 1000x700): a lifestyle-style photo of a SimpliSafe system in a home
      - Driver images (75x75, 500x500, 1000x1000): the base station or keypad on a **white** background
      Use your own photos, not SimpliSafe marketing images.
- [ ] Optional but recommended: ask Aaron Bach (bachya) whether he's OK with the port being credited (guideline 2.1.2)
- [ ] Optional: create a Homey Community topic and set `homeyCommunityTopicId`

Publishing:
1. `homey app publish` (from this folder, signed in with the account that should own the app)
2. In the Homey Developer Tools (tools.developer.homey.app), open the build, release it to **Test** first
   and try it via the test link, then **Submit for certification**. Athom reviews it before it goes Live.

Review risk to know about: the guidelines prefer the brand's own icon for brand apps. We use an
original icon on purpose (trademark). If the reviewer asks, explain that the app is unofficial.
