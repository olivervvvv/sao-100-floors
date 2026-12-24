"""Every count in the backpack list, and the words of every chosen button, can be read: at least 4.5:1 against what is behind them,
plain, hovered and selected, on a desktop and on a phone. See-through layers are laid over black and over white, and the worse one counts."""

CONTRAST = """(nodes) => {
  const rgba = text => { const n = text.match(/[\\d.]+/g).map(Number); return [n[0],n[1],n[2],n[3] ?? 1]; };
  const over = (top, under) => [0,1,2].map(i => top[i]*top[3]+under[i]*(1-top[3]));
  const light = c => { const [r,g,b] = c.map(v => (v /= 255) <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4); return .2126*r+.7152*g+.0722*b; };
  const ratio = (a, b) => { const [x,y] = [light(a),light(b)].sort((p,q) => q-p); return (x+.05)/(y+.05); };
  return nodes.map(node => {
    let layers = [], worst = 99;
    for (let e = node; e; e = e.parentElement) {
      const s = getComputedStyle(e), stops = s.backgroundImage.match(/rgba?\\([^)]+\\)/g);
      layers.push(stops ? stops.map(rgba) : [rgba(s.backgroundColor)]);
    }
    for (const base of [[0,0,0],[255,255,255]]) {
      let behind = [base];
      for (const layer of layers.toReversed()) behind = behind.flatMap(b => layer.map(l => over(l,b)));
      for (const b of behind) worst = Math.min(worst,ratio(over(rgba(getComputedStyle(node).color),b),b));
    }
    return [node.textContent,Math.round(worst*100)/100];
  });
}"""


def readable(page, selector, what):
    seen = page.locator(selector).evaluate_all(CONTRAST)
    assert seen, what
    low = [s for s in seen if s[1] < 4.5]
    assert not low, f"{what}: {low}"
    return min(s[1] for s in seen)


def run(opened):
    for name, options in (("desktop", {"viewport": {"width": 1280, "height": 720}}),
                          ("phone", {"viewport": {"width": 844, "height": 390}, "has_touch": True, "is_mobile": True})):
        with opened(**options) as page:
            page.evaluate("for (const id of ['wood','iron','core','shard','potion','bun']) test24.bag.add(id,2)")
            page.evaluate("test24.actions.dispatch({id:'ui.menu'})")
            page.wait_for_selector("#menu[data-page=bag]")
            worst = {}
            for tab in ("material", "key", "consumable"):
                page.evaluate("id => test24.actions.dispatch({id:'menu.tab',tab:id})", tab)
                page.wait_for_timeout(300)
                rows = page.locator(".mpick").count()
                assert rows >= (1 if tab == "key" else 2), tab  # the floor has one key piece
                for i in range(rows):
                    page.locator(".mpick").nth(i).click()
                    page.wait_for_timeout(120)
                    assert page.locator(".mpick").nth(i).get_attribute("aria-pressed") == "true"
                    worst["selected, hovered"] = min(worst.get("selected, hovered", 99), readable(page, ".mpick i", f"{tab} {i}"))
                    page.locator(".mpick").nth((i + 1) % rows).hover()  # alone, the row is its own neighbour
                    worst["neighbour, hovered"] = min(worst.get("neighbour, hovered", 99), readable(page, ".mpick i", f"{tab} {i} hover"))
                    page.mouse.move(1, 1)
                    worst["at rest"] = min(worst.get("at rest", 99), readable(page, ".mpick i", f"{tab} {i} rest"))
                worst["chosen"] = min(worst.get("chosen", 99), readable(page, "#menuBody button[aria-pressed=true]", "chosen buttons"))
            print(" ", name, worst)
