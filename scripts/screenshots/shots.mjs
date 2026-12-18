// One entry per image in public/images/docs, named after the file.
//
//   path    page to open; {saas}, {blog}, {link}, {pixel}, {board} and {team} are seeded ids
//   setup   what to do on the page before the capture: open a dialog, fill a field
//   width   a narrower window, for crops that would otherwise be wide and short
//   height  a taller window, for crops that reach further down the page
//   target  'page' (default): the whole content area, down to the end of its content
//           'window': the whole window, sidebar included, down to the end of the content
//           'viewport': the window as it is
//           page => locator: just that element
//           page => [locators]: one area around all of them, plus padding
//   padding space around a [locators] target: 12px unless set, or { top, right, bottom, left }
//   manual  the reason a shot is not automated; the runner lists these and skips them

const button = (page, name) => page.getByRole('button', { name, exact: true }).first();

const click =
  (...names) =>
  async page => {
    for (const name of names) {
      await button(page, name).click();
      await page.waitForTimeout(400);
    }
  };

const dialog = page => page.getByRole('dialog').last();
const sidebar = page => page.locator('[data-sidebar="sidebar"]').first();

// The top of the sidebar: the logo and the first group of links.
const sidebarTop = page => [
  page.locator('[data-sidebar="header"]').first(),
  page.locator('[data-sidebar="content"] [data-sidebar="group"]').first(),
];

// Search the sessions list and wait for the filtered results, not the unfiltered ones.
const searchSessions = async (page, search) => {
  await Promise.all([
    page.waitForResponse(res => res.url().includes(`search=${search}`)),
    page.getByRole('searchbox', { name: 'Search' }).fill(search),
  ]);
  await page.waitForTimeout(800);
};

// A session profile opens as a dialog over the sessions list.
const openProfile = search => async page => {
  if (search) await searchSessions(page, search);
  await page.getByRole('link', { name: 'Avatar' }).first().click();
};

// The session with the most visits on the first page of the list, so the profile has a
// history to show. Visits is the table's second column.
const openBusiestProfile = async page => {
  const rows = page.getByRole('row');
  await rows.nth(1).waitFor();
  const visits = await rows.evaluateAll(trs =>
    trs.slice(1).map(tr => Number(tr.querySelectorAll('td, [role="cell"]')[1]?.textContent) || 0),
  );
  const busiest = visits.indexOf(Math.max(...visits));
  await rows
    .nth(busiest + 1)
    .getByRole('link', { name: 'Avatar' })
    .click();
};

// Pick an event, and optionally one of its properties, on the event properties page.
const pickEvent = async (page, event) => {
  await page.getByRole('combobox').filter({ hasText: 'Select an event' }).click();
  await page.getByRole('option', { name: event }).click();
};

// The filter's Event Properties tab, on a page under Events.
const openEventProperties = async page => {
  await click('Filter')(page);
  await page
    .getByRole('dialog')
    .first()
    .getByRole('tab', { name: /Event Properties/ })
    .click();
};

// A number condition in an open filter: revenue greater than an amount.
const revenueOver = async (page, amount) => {
  const filter = page.getByRole('dialog').first();
  await filter.getByRole('option', { name: 'revenue', exact: true }).click();
  await filter.getByRole('combobox').filter({ hasText: 'Is' }).last().click();
  await page.getByRole('option', { name: 'Greater than', exact: true }).click();
  await filter.getByRole('textbox').last().fill(amount);
};

// A conversion step for the attribution report, which is empty until one is chosen.
const pickConversion = async page => {
  await button(page, 'Triggered event').click();
  await page.getByRole('combobox', { name: 'Conversion step' }).click();
  await page.getByRole('option', { name: 'signup_completed' }).click();
};

// The card around some text or element: the nearest bordered ancestor big enough to be a
// panel, so a bordered button or switch inside it doesn't count.
const card = async (page, text) => {
  const inner = typeof text === 'string' ? page.getByText(text, { exact: true }).first() : text;
  await inner.waitFor();
  await inner.evaluate(el => {
    for (const marked of document.querySelectorAll('[data-shot-card]')) {
      marked.removeAttribute('data-shot-card');
    }
    let node = el.parentElement;
    while (node && node !== document.body) {
      const { width, height } = node.getBoundingClientRect();
      // Cards draw their edge with a ring (a box shadow) rather than a border.
      const edged =
        parseFloat(getComputedStyle(node).borderTopWidth) > 0 || node.dataset.slot === 'card';
      if (edged && width >= 300 && height >= 80) {
        break;
      }
      node = node.parentElement;
    }
    (node ?? el).setAttribute('data-shot-card', '');
  });
  return page.locator('[data-shot-card]');
};

// A section heading and what sits under it, such as a card or table, for sections whose
// heading is outside the card: the nearest block around the heading that holds more than it.
const headed = async (page, name) => {
  const heading = page.getByRole('heading', { name, exact: true }).first();
  await heading.waitFor();
  await heading.evaluate(el => {
    for (const marked of document.querySelectorAll('[data-shot-headed]')) {
      marked.removeAttribute('data-shot-headed');
    }
    const height = el.getBoundingClientRect().height;
    let node = el.parentElement;
    while (node.parentElement && node.getBoundingClientRect().height < height * 3) {
      node = node.parentElement;
    }
    node.setAttribute('data-shot-headed', '');
  });
  return page.locator('[data-shot-headed]');
};

// The widest block around an element that is still narrower than the content area, such as
// a centered form column.
const column = async (page, inner) => {
  await inner.waitFor();
  await inner.evaluate(el => {
    for (const marked of document.querySelectorAll('[data-shot-column]')) {
      marked.removeAttribute('data-shot-column');
    }
    const limit = document.querySelector('main, [data-shot-pane]')?.clientWidth ?? innerWidth;
    let node = el;
    while (node.parentElement && node.parentElement.getBoundingClientRect().width < limit * 0.7) {
      node = node.parentElement;
    }
    node.setAttribute('data-shot-column', '');
  });
  return page.locator('[data-shot-column]');
};

// The smallest block around an element that also holds another, such as a section and its
// controls.
const section = async (page, inner, other) => {
  await inner.waitFor();
  await other.waitFor();
  const handle = await other.elementHandle();
  await inner.evaluate((el, otherEl) => {
    for (const marked of document.querySelectorAll('[data-shot-section]')) {
      marked.removeAttribute('data-shot-section');
    }
    let node = el;
    while (node && !node.contains(otherEl)) node = node.parentElement;
    node?.setAttribute('data-shot-section', '');
  }, handle);
  return page.locator('[data-shot-section]');
};

const combobox = (page, text) => page.getByRole('combobox').filter({ hasText: text }).first();
const datePicker = page => combobox(page, 'Last 30 days');

// A select opened, with the list it shows.
const openSelect = text => page => combobox(page, text).click();
const listbox = page => page.getByRole('listbox').last();

// In an open filter dialog: pick a field, then a value from the list it opens. A value list
// is a popover, which is a dialog too, so the filter is the first dialog and the list the second.
const addFilter = async (page, field, value) => {
  const filter = page.getByRole('dialog').first();
  await filter.getByRole('option', { name: field, exact: true }).click();
  await filter.getByRole('combobox').filter({ hasText: 'Select' }).last().click();
  const values = page.getByRole('dialog').nth(1);
  const option = value
    ? values.getByRole('option', { name: value, exact: true })
    : values.getByRole('option').first();
  await option.click();
  // Close the value list if it stays open for more picks.
  if (await values.isVisible()) await page.keyboard.press('Escape');
};

// Click the empty space beside the Filter button, so a field loses its focus outline. The
// page heading won't do: it links to the website's overview.
const clickBlank = async page => {
  const box = await button(page, 'Filter').boundingBox();
  await page.mouse.click(box.x + box.width + 100, box.y + box.height / 2);
};

// Click a dialog's heading, a neutral spot, so the last field loses its focus outline.
const blur = page => page.getByRole('dialog').first().getByRole('heading').first().click();

// Settings switches save as soon as they change. Answer the save in the browser instead, so
// a shot doesn't change the database for the shots after it.
const keepSettings = page =>
  page.route(/\/api\/websites\/[^/?]+$/, route =>
    route.request().method() === 'POST' ? route.fulfill({ json: {} }) : route.continue(),
  );

const toggle = name => async page => {
  await keepSettings(page);
  await page.getByRole('switch', { name }).click();
  // Wait out the "Saved." toast, which can sit over the card.
  await page.getByText('Saved.').waitFor({ state: 'hidden', timeout: 15000 });
};

// "Click the Add button" steps, in a narrow window so the image stays readable.
const NARROW = 1024;

// On a list page: the sidebar, the heading with its Add button and the list, so readers see
// where they are.
const addOnList = { width: NARROW, target: 'window' };

// On a website's report pages the button sits below the filter bar, beside the search box:
// the heading down to that row.
const addButton = (heading, name) => ({
  width: NARROW,
  target: page => [
    page.getByRole('heading', { name: heading, exact: true }).first(),
    // The input's parent is the bordered field, icon included.
    page.getByRole('searchbox').first().locator('xpath=..'),
    button(page, name),
  ],
});

// Funnels and goals show as a table or as cards, and the app remembers the last choice,
// so every shot that depends on it picks one. The cards show each one's results.
const cardView = click('Switch to card view');
const tableView = click('Switch to table view');
const firstRowMenu = page => page.getByRole('row').nth(1).getByRole('button');
const openFirstRowMenu = async page => {
  await tableView(page);
  await firstRowMenu(page).click();
};
const editFirstRow = async page => {
  await openFirstRowMenu(page);
  await page.getByRole('menuitem', { name: 'Edit' }).click();
};

// Board design controls are icon buttons: the last + adds a row, and each empty column has one.
const plusButtons = page => page.locator('button:has(svg.lucide-plus)');
// Each row is its control bar above a panel group of columns, so a row is the group's parent.
const boardRows = page => page.locator('[data-group]').locator('xpath=..');

// The header has two "admin" buttons: the account menu, then the team switcher.
const teamSwitcher = page => page.getByRole('button', { name: 'admin' }).nth(1);

const SETTINGS = '/websites/{saas}/settings';
const OVERVIEW = '/websites/{saas}';

const REPLAYS = 'needs recorded rrweb sessions, which the seed does not generate';
const HEATMAPS = 'renders the live website in an iframe, and the demo sites do not exist';
const TWO_FACTOR = 'shows a one-time secret, QR code or login step';

export const shots = [
  // Navigation
  { name: 'navbar', path: '/websites', target: sidebarTop },
  {
    name: 'navbar-settings',
    path: '/websites',
    setup: page => page.locator('[data-sidebar="footer"]').getByText('admin').click(),
    target: page => [page.locator('[data-sidebar="footer"]'), page.getByRole('menu')],
  },
  { name: 'website-navbar', path: OVERVIEW, target: sidebar },
  {
    name: 'traffic-navbar',
    path: '/websites/{saas}/sessions',
    target: page => [
      page.locator('[data-sidebar="header"]').first(),
      page.locator('[data-sidebar="group"]').filter({ hasText: 'Traffic' }).first(),
    ],
  },
  {
    name: 'team-quick-access',
    path: '/websites',
    setup: page => teamSwitcher(page).click(),
    target: page => [teamSwitcher(page), page.getByRole('menu')],
  },
  {
    name: 'login',
    path: '/login',
    loggedOut: true,
    setup: async page => {
      await page.getByRole('textbox', { name: 'Username' }).fill('admin');
      await page.getByRole('textbox', { name: 'Password' }).fill('umami');
      await page.getByRole('heading', { name: 'umami' }).click();
    },
    // The logo above the heading, down to the form.
    target: page => [
      page.getByRole('heading', { name: 'umami' }).locator('xpath=..').locator('svg').first(),
      page.locator('form').first(),
    ],
    padding: 48,
  },

  // Websites
  { name: 'website-add', path: '/websites', ...addOnList },
  { name: 'website-add-form', path: '/websites', setup: click('Add website'), target: dialog },
  {
    name: 'website-edit',
    path: OVERVIEW,
    width: NARROW,
    // The sidebar and the website's header, down to the filter bar.
    target: page => [
      ...sidebarTop(page),
      page.getByRole('heading', { name: 'Demo SaaS' }),
      button(page, 'Edit'),
      datePicker(page),
    ],
  },
  {
    name: 'website-tracking-code',
    path: SETTINGS,
    target: async page => [await headed(page, 'Tracking code')],
  },
  {
    name: 'website-transfer',
    path: SETTINGS,
    target: page => card(page, button(page, 'Transfer')),
  },
  { name: 'website-transfer-form', path: SETTINGS, setup: click('Transfer'), target: dialog },
  { name: 'share-url', path: SETTINGS, target: async page => [await headed(page, 'Share')] },
  {
    name: 'share-url-form',
    path: SETTINGS,
    setup: async page => {
      await (await headed(page, 'Share')).getByRole('button', { name: 'Add' }).click();
      await dialog(page).getByRole('textbox', { name: 'Name' }).fill('Client report');
    },
    target: dialog,
  },
  { name: 'share-details', path: '/share/demo-saas-share' },
  {
    name: 'heatmap-edit',
    path: SETTINGS,
    setup: toggle('Heatmaps'),
    target: page => card(page, page.getByRole('switch', { name: 'Heatmaps' })),
  },
  {
    name: 'replay-edit',
    path: SETTINGS,
    setup: toggle('Replays'),
    target: page => card(page, page.getByRole('switch', { name: 'Replays' })),
  },

  // Overview and filters
  { name: 'screenshot', path: OVERVIEW },
  {
    name: 'filter-access',
    path: OVERVIEW,
    // Wide enough for the five metrics to sit in one row.
    width: 1280,
    // The sidebar and the website's header, down to the metrics the filters apply to.
    target: page => [
      ...sidebarTop(page),
      page.getByRole('heading', { name: 'Demo SaaS' }),
      button(page, 'Edit'),
      datePicker(page),
      page.getByText('Visit duration', { exact: true }).first().locator('xpath=../..'),
    ],
    // Stop just below the metrics, before the next sidebar group's label.
    padding: { top: 12, right: 12, bottom: 4, left: 12 },
  },
  {
    name: 'filter-add',
    path: OVERVIEW,
    // A Country condition with its value list open and three countries picked.
    setup: async page => {
      await click('Filter')(page);
      const filter = page.getByRole('dialog').first();
      await filter.getByRole('option', { name: 'Country', exact: true }).click();
      await filter.getByRole('combobox').filter({ hasText: 'Select' }).last().click();
      const values = page.getByRole('dialog').nth(1).getByRole('option');
      for (const i of [0, 1, 2]) await values.nth(i).click();
    },
    target: page => page.getByRole('dialog').first(),
  },
  {
    name: 'filter-card',
    path: OVERVIEW,
    // The top country hovered, as the row to click. The metrics panels have no border: the
    // heading's grandparent holds the heading, the table and the More button.
    setup: page =>
      page
        .getByRole('row', { name: /United States/ })
        .first()
        .hover(),
    target: page => [page.getByRole('heading', { name: 'Location' }).locator('xpath=../..')],
  },
  {
    name: 'filter-details',
    path: `${OVERVIEW}?country=eq.US`,
    // The header down to the chart, so the filter shows where it sits on the page.
    target: page => [
      page.getByRole('heading', { name: 'Demo SaaS' }),
      button(page, 'Edit'),
      // The leftmost element: the heading has an icon before it.
      button(page, 'Filter'),
      button(page, 'Notes'),
    ],
  },
  {
    name: 'filter-date-range',
    path: OVERVIEW,
    setup: page => datePicker(page).click(),
    target: page => [datePicker(page), page.getByRole('listbox')],
  },
  {
    name: 'filter-view',
    path: `${OVERVIEW}?country=eq.US,DE,FR&os=eq.Mac OS,Windows 10,iOS`,
    setup: click('Filter'),
    target: dialog,
  },
  {
    name: 'filter-property',
    path: '/websites/{saas}/events',
    setup: async page => {
      await openEventProperties(page);
      await addFilter(page, 'currency', 'USD');
      await revenueOver(page, '50');
      await blur(page);
    },
    target: page => page.getByRole('dialog').first(),
  },
  {
    name: 'tag-filters',
    path: OVERVIEW,
    setup: async page => {
      await click('Filter')(page);
      await dialog(page).getByText('Tag', { exact: true }).click();
    },
    target: dialog,
  },
  { name: 'tag-details', path: '/websites/{saas}/metrics?view=tag' },

  // Compare
  {
    name: 'compare-date',
    path: '/websites/{saas}/compare',
    setup: openSelect('Previous period'),
    target: page => [datePicker(page), combobox(page, 'Previous period'), listbox(page)],
  },
  {
    name: 'compare-graph',
    path: '/websites/{saas}/compare',
    target: page => card(page, page.locator('svg.recharts-surface, canvas').first()),
  },
  {
    name: 'compare-metrics',
    path: '/websites/{saas}/compare',
    // The tables below the chart: the dimension select and the Current and Previous tables.
    target: async page => [
      await section(
        page,
        page.getByRole('heading', { name: 'Previous', exact: true }),
        combobox(page, 'Path'),
      ),
    ],
  },

  // Events and sessions
  { name: 'events-chart', path: '/websites/{saas}/events' },
  {
    name: 'events-properties',
    path: '/websites/{saas}/events/properties',
    setup: async page => {
      await pickEvent(page, 'purchase');
      await page.getByRole('combobox', { name: 'Property' }).click();
      await page.getByRole('option', { name: 'plan' }).click();
      await clickBlank(page);
    },
    // A tall window holds the report down to the first few sessions, not the whole list.
    height: 2000,
    target: page => [
      page.getByRole('heading', { name: 'Demo SaaS' }),
      button(page, 'Edit'),
      page.getByRole('table').last().getByRole('row').nth(5),
    ],
  },
  {
    name: 'events-properties-filter',
    path: '/websites/{saas}/events/properties',
    setup: async page => {
      await openEventProperties(page);
      await addFilter(page, 'plan', 'enterprise');
      await addFilter(page, 'billing', 'annual');
      await revenueOver(page, '100');
      await blur(page);
    },
    target: page => page.getByRole('dialog').first(),
  },
  { name: 'sessions-activity', path: '/websites/{saas}/sessions' },
  {
    name: 'sessions-profile',
    path: '/websites/{saas}/sessions',
    setup: openBusiestProfile,
    target: dialog,
  },
  {
    name: 'sessions-properties',
    path: '/websites/{saas}/sessions/properties',
    // A property picked, so the page shows its values.
    setup: async page => {
      await page.getByRole('combobox', { name: 'Property' }).click();
      await page.getByRole('option', { name: 'plan' }).click();
      await clickBlank(page);
    },
  },
  {
    name: 'sessions-properties-filter',
    path: '/websites/{saas}/sessions/properties',
    // The filter's Session Properties tab, with a condition on two properties.
    setup: async page => {
      await click('Filter')(page);
      await page
        .getByRole('dialog')
        .first()
        .getByRole('tab', { name: /Session Properties/ })
        .click();
      await addFilter(page, 'plan');
      await addFilter(page, 'role');
      await blur(page);
    },
    target: dialog,
  },
  {
    name: 'distinct-id-search',
    path: '/websites/{saas}/sessions',
    setup: page => searchSessions(page, 'user-1001'),
  },
  {
    name: 'sessions-linked-ids',
    path: '/websites/{saas}/sessions',
    setup: openProfile('user-1001'),
    target: dialog,
  },
  {
    name: 'sessions-activity-properties',
    path: '/websites/{saas}/sessions',
    setup: async page => {
      await openProfile('user-1001')(page);
      await dialog(page)
        .getByRole('tab', { name: /^Properties/ })
        .click();
    },
    target: dialog,
  },

  // Funnels and goals
  {
    name: 'funnel-add',
    path: '/websites/{saas}/funnels',
    ...addButton('Demo SaaS', 'Funnel'),
  },
  {
    name: 'funnel-add-form',
    path: '/websites/{saas}/funnels',
    setup: click('Funnel'),
    target: dialog,
  },
  {
    name: 'funnel-steps',
    path: '/websites/{saas}/funnels',
    setup: editFirstRow,
    target: dialog,
  },
  { name: 'funnel-details', path: '/websites/{saas}/funnels', setup: cardView },
  {
    name: 'funnel-edit',
    path: '/websites/{saas}/funnels',
    setup: openFirstRowMenu,
    target: page => [page.getByRole('row').nth(1), page.getByRole('menu')],
  },
  {
    name: 'funnel-maximized',
    path: '/websites/{saas}/funnels',
    setup: async page => {
      await cardView(page);
      await page.getByText('Signup funnel', { exact: true }).first().click();
    },
    target: 'viewport',
  },
  {
    name: 'goal-add',
    path: '/websites/{saas}/goals',
    ...addButton('Demo SaaS', 'Goal'),
  },
  { name: 'goal-add-form', path: '/websites/{saas}/goals', setup: click('Goal'), target: dialog },
  {
    name: 'goal-action',
    path: '/websites/{saas}/goals',
    setup: editFirstRow,
    target: dialog,
  },
  { name: 'goal-details', path: '/websites/{saas}/goals', setup: cardView },
  {
    name: 'goal-edit',
    path: '/websites/{saas}/goals',
    setup: openFirstRowMenu,
    target: page => [page.getByRole('row').nth(1), page.getByRole('menu')],
  },
  {
    name: 'goal-maximized',
    path: '/websites/{saas}/goals',
    setup: async page => {
      await cardView(page);
      await page.getByText('Signups', { exact: true }).first().click();
    },
    target: 'viewport',
  },

  // Other insights
  {
    name: 'journey-steps',
    path: '/websites/{saas}/journeys',
    // The website's header down to the step fields, so readers see where they are.
    target: page => [
      page.getByRole('heading', { name: 'Demo SaaS' }),
      button(page, 'Edit'),
      // The leftmost element: the heading has an icon before it.
      button(page, 'Filter'),
      page.getByText('Steps', { exact: true }),
      page.getByRole('combobox', { name: 'End Step' }),
    ],
  },
  { name: 'journey-details', path: '/websites/{saas}/journeys' },
  {
    name: 'journey-select-node',
    path: '/websites/{saas}/journeys',
    setup: page => page.getByText('/pricing', { exact: true }).first().click(),
  },
  {
    name: 'journey-hover-node',
    path: '/websites/{saas}/journeys',
    // A path selected, then a count in the last step hovered, which shows the drop-off. The
    // topmost one, so the card doesn't scroll. Selected nodes carry a CSS module class with
    // "selected" in its name, and only counts after the first step can be hovered.
    setup: async page => {
      await page.getByText('/pricing', { exact: true }).first().click();
      await page.locator('[class*="selected"] [tabindex="0"]').evaluateAll(counts => {
        // Counts are right-aligned and as wide as their text, so steps line up on the right.
        const boxes = counts.map(count => count.getBoundingClientRect());
        const lastStep = Math.max(...boxes.map(box => box.right));
        const top = Math.min(...boxes.filter(box => box.right === lastStep).map(box => box.y));
        counts[boxes.findIndex(box => box.right === lastStep && box.y === top)].setAttribute(
          'data-shot-hover',
          '',
        );
      });
      await page.locator('[data-shot-hover]').hover();
    },
    // Tall enough to hold the card, so the crop doesn't scroll the count from under the mouse.
    height: 1800,
    target: page => card(page, page.getByText('/pricing', { exact: true }).first()),
  },
  {
    name: 'retention-date',
    path: '/websites/{saas}/retention',
    setup: openSelect('October'),
    target: page => [combobox(page, 'October'), combobox(page, '2026'), listbox(page)],
  },
  { name: 'retention-details', path: '/websites/{saas}/retention' },
  {
    name: 'attribution-model',
    path: '/websites/{saas}/attribution',
    setup: pickConversion,
    target: page => [
      button(page, 'Filter'),
      datePicker(page),
      page.getByRole('combobox', { name: 'Conversion step' }),
    ],
  },
  { name: 'attribution-details', path: '/websites/{saas}/attribution', setup: pickConversion },
  {
    name: 'breakdown-fields',
    path: '/websites/{saas}/breakdown',
    // The buttons and the Fields list, which scrolls, with room around so its cut reads as
    // a scroll.
    setup: async page => {
      await click('Fields')(page);
      await dialog(page).getByRole('option', { name: 'Country', exact: true }).click();
    },
    target: page => [button(page, 'Filter'), button(page, 'Fields'), dialog(page)],
    padding: 32,
  },
  {
    name: 'breakdown-filter',
    path: '/websites/{saas}/breakdown',
    setup: click('Filter'),
    target: dialog,
  },
  { name: 'breakdown-details', path: '/websites/{saas}/breakdown' },
  {
    name: 'revenue-currency',
    path: '/websites/{saas}/revenue',
    setup: openSelect('USD'),
    target: page => [combobox(page, 'USD'), listbox(page)],
  },
  {
    name: 'revenue-details',
    path: '/websites/{saas}/revenue',
    // Full width keeps the Sources and Location tables side by side, and a tall window holds
    // the report down to the first few customers, not the whole list.
    height: 2000,
    target: page => [
      page.getByRole('heading', { name: 'Demo SaaS' }),
      page.getByRole('table').last().getByRole('row').nth(3),
    ],
  },
  { name: 'ai-traffic-details', path: '/websites/{saas}/ai-traffic' },
  {
    name: 'ai-traffic-conversion',
    path: '/websites/{saas}/ai-traffic',
    setup: async page => {
      await button(page, 'Add conversion').click();
      await page.getByRole('combobox', { name: 'Event name' }).click();
      await page.getByRole('option', { name: 'signup_completed' }).click();
    },
    target: dialog,
  },
  { name: 'utm-details', path: '/websites/{saas}/utm' },
  { name: 'performance-details', path: '/websites/{saas}/performance' },
  {
    name: 'performance-metric',
    path: '/websites/{saas}/performance',
    setup: page => page.getByRole('button', { name: /^LCP/ }).click(),
    // The percentile control and the metric cards, without the chart below.
    target: page => [
      page.getByText('Percentile', { exact: true }),
      page.getByRole('button', { name: /^LCP/ }),
      page.getByRole('button', { name: /^TTFB/ }),
    ],
    // Cut at the cards' bottom border, and clear of the date controls above.
    padding: { top: 8, right: 12, bottom: 1, left: 12 },
  },

  // Segments and cohorts
  {
    name: 'segment-add',
    path: '/websites/{saas}/segments',
    ...addButton('Demo SaaS', 'Segment'),
  },
  {
    name: 'segment-filter',
    path: '/websites/{saas}/segments',
    // A filled-in example: a name and two conditions.
    setup: async page => {
      await click('Segment')(page);
      await page.getByRole('textbox', { name: 'Name' }).fill('US pricing visitors');
      await addFilter(page, 'Path', '/pricing');
      await addFilter(page, 'Country', 'United States');
      await blur(page);
    },
    target: page => page.getByRole('dialog').first(),
  },
  {
    name: 'segment-save',
    // The docs show the second way to save a segment: filters on the Overview page, then the
    // Save segment button beside them.
    path: `${OVERVIEW}?country=eq.US&device=eq.mobile`,
    target: page => [
      page.getByRole('heading', { name: 'Demo SaaS' }),
      button(page, 'Filter'),
      datePicker(page),
      button(page, 'Save segment'),
      // The last metric's box, two levels above its label, with the value and change.
      page.getByText('Visit duration', { exact: true }).first().locator('xpath=../..'),
    ],
  },
  {
    name: 'segment-apply',
    path: OVERVIEW,
    setup: async page => {
      await click('Filter')(page);
      await dialog(page).getByRole('tab', { name: 'Segments' }).click();
      await dialog(page).getByText('Mobile visitors').click();
    },
    target: dialog,
  },
  { name: 'segment-table', path: '/websites/{saas}/segments' },
  {
    name: 'cohort-add',
    path: '/websites/{saas}/cohorts',
    ...addButton('Demo SaaS', 'Cohort'),
  },
  {
    name: 'cohort-filter',
    path: '/websites/{saas}/cohorts',
    // A filled-in example: a name, an action and a condition.
    setup: async page => {
      await click('Cohort')(page);
      const form = page.getByRole('dialog').first();
      await form.getByRole('textbox', { name: 'Name' }).fill('US signups');
      await button(form, 'Triggered event').click();
      await form.getByRole('combobox', { name: 'LookupField' }).click();
      await page.getByRole('option', { name: 'signup_completed', exact: true }).click();
      await addFilter(page, 'Country', 'United States');
      await blur(page);
    },
    target: page => page.getByRole('dialog').first(),
  },
  {
    name: 'cohort-apply',
    path: OVERVIEW,
    setup: async page => {
      await click('Filter')(page);
      await dialog(page).getByRole('tab', { name: 'Cohorts' }).click();
      await dialog(page).getByText('Signed up').click();
    },
    target: dialog,
  },
  { name: 'cohort-table', path: '/websites/{saas}/cohorts' },

  // Annotations
  { name: 'annotation-chart', path: OVERVIEW, target: page => card(page, button(page, 'Notes')) },
  { name: 'annotation-add', path: OVERVIEW, setup: click('Notes', 'Add note'), target: dialog },
  {
    name: 'annotation-marker',
    // Months, so each bar carries a note and the markers are easy to see.
    path: `${OVERVIEW}?date=90day&unit=month`,
    width: NARROW,
    target: page => [page.locator('svg.recharts-surface, canvas').first(), button(page, 'Notes')],
  },
  {
    name: 'annotation-tooltip',
    path: OVERVIEW,
    setup: page => button(page, 'Newsletter sent, Product Hunt launch').hover(),
    target: page => card(page, button(page, 'Notes')),
  },
  { name: 'annotation-details', path: OVERVIEW, setup: click('Notes'), target: dialog },

  // Errors
  { name: 'errors-list', path: '/websites/{saas}/errors' },
  {
    name: 'errors-issue',
    path: '/websites/{saas}/errors',
    // An issue's occurrences list, then the details of its latest occurrence.
    setup: async page => {
      await page
        .getByRole('link', { name: /^TypeError/ })
        .first()
        .click();
      // Occurrence times link to their details, like "Nov 30, 2026, 5:17:55 PM".
      await page
        .getByRole('link', { name: /, 2026, / })
        .first()
        .click();
    },
    target: dialog,
  },

  // Links and pixels
  // Full width, so the link and destination columns are cut as little as the table allows.
  { name: 'link-add', path: '/links', ...addOnList, width: 1600 },
  { name: 'link-add-form', path: '/links', setup: click('Add link'), target: dialog },
  {
    name: 'link-customize-preview',
    manual: 'the link form in this umami version has no preview fields',
  },
  { name: 'link-utm', manual: 'the link form in this umami version has no UTM fields' },
  { name: 'link-overview', path: '/links/{link}' },
  { name: 'link-table', path: '/links' },
  { name: 'pixel-add', path: '/pixels', ...addOnList, width: 1600 },
  { name: 'pixel-add-form', path: '/pixels', setup: click('Add pixel'), target: dialog },
  { name: 'pixel-overview', path: '/pixels/{pixel}' },
  { name: 'pixel-table', path: '/pixels' },

  // Boards
  { name: 'board-navbar', path: '/boards', target: sidebarTop },
  { name: 'board-add', path: '/boards', setup: click('Add board'), target: dialog },
  { name: 'board-table', path: '/boards' },
  { name: 'board-clone', path: '/boards/{board}', setup: click('Clone'), target: dialog },
  {
    name: 'board-edit',
    path: '/boards/{board}/edit',
    target: async page => [await column(page, page.getByRole('heading', { name: 'Share' }))],
  },
  { name: 'board-details', path: '/boards/{board}' },
  {
    name: 'board-design',
    path: '/boards/{board}/design',
    // The first row's column hovered, which shows its component controls under the row's bar.
    setup: page => boardRows(page).first().locator('[data-panel]').first().hover(),
    target: page => [
      page.getByRole('heading', { name: 'Demo SaaS overview' }),
      button(page, 'Save'),
      boardRows(page).first(),
    ],
  },
  {
    name: 'board-add-row',
    path: '/boards/{board}/design',
    // A new row, split into two empty columns, and the Add row button below it.
    setup: async page => {
      await click('Add row')(page);
      await button(boardRows(page).last(), 'Add column').click();
      await page.mouse.move(0, 0);
    },
    target: page => [boardRows(page).last(), button(page, 'Add row')],
  },
  {
    name: 'board-component',
    path: '/boards/{board}/design',
    setup: async page => {
      await plusButtons(page).last().click();
      await page.waitForTimeout(500);
      // The new row's empty column: its + comes just before the add-row +.
      await plusButtons(page).nth(-2).click();
      await page.getByText('Visitors chart', { exact: true }).click();
    },
    target: dialog,
  },

  // Teams and users
  { name: 'team-add', path: '/settings/teams', ...addOnList },
  { name: 'team-add-form', path: '/settings/teams', setup: click('Create team'), target: dialog },
  { name: 'team-view', path: '/settings/teams' },
  {
    name: 'team-details',
    path: '/settings/teams/{team}',
    target: page => card(page, page.getByRole('textbox', { name: 'Access code' })),
  },
  { name: 'team-join-form', path: '/settings/teams', setup: click('Join team'), target: dialog },
  {
    name: 'team-member-edit',
    path: '/settings/teams/{team}',
    target: page => [
      page.getByRole('heading', { name: 'Members' }),
      page.getByRole('table').last(),
    ],
  },
  { name: 'team-website', path: '/teams/{team}/websites', ...addOnList },
  { name: 'user-create', path: '/admin/users', ...addOnList },
  { name: 'user-create-form', path: '/admin/users', setup: click('Create user'), target: dialog },

  // Two-factor authentication
  { name: 'two-factor-settings', path: '/settings/security' },
  { name: 'two-factor-admin-security', path: '/admin/security' },
  { name: 'two-factor-setup-qr', manual: TWO_FACTOR },
  { name: 'two-factor-backup-codes', manual: TWO_FACTOR },
  { name: 'two-factor-login', manual: TWO_FACTOR },
  { name: 'two-factor-admin-reset', manual: TWO_FACTOR },

  // Replays and heatmaps
  { name: 'replay-details', manual: REPLAYS },
  { name: 'replay-session', manual: REPLAYS },
  { name: 'replay-player', manual: REPLAYS },
  { name: 'replay-save', manual: REPLAYS },
  { name: 'replay-save-detail', manual: REPLAYS },
  { name: 'heatmap-pages', manual: HEATMAPS },
  { name: 'heatmap-clicks', manual: HEATMAPS },
  { name: 'heatmap-scroll', manual: HEATMAPS },
  { name: 'heatmap-screen-width', manual: HEATMAPS },

  // Not from the app
  { name: 'migrate-v1-v2', manual: 'terminal output from the v1 to v2 migration' },
  { name: 'change-password', manual: 'not used on any docs page' },
];
