---
quest_id: "quest-f046-locked-sluice-order"
floor: 46
strata_act: 5
title_zh: "少了一行的鎖閘令"
title_en: "The Order Missing a Line"
quest_type: "支線任務"
recommended_level: 62
estimated_duration_min: 35
cross_floor_thread: ""
prerequisites:
  - "主線《園子為誰而留》已完成（任一結局）"
  - "建議等級 Lv.61–65"
world_flags_set:
  - "flag_f046_order_restored"   # 每位玩家各自記錄；不改變水位、物價與 Boss 戰條件
ai_assisted: true
ai_workflow: "AI 依 README 城主府段落、boss.md 第 0 節與主線任務檔草擬；不改動主線結局、水位時段與任何既有旗標，只新增一個玩家個人旗標；獎勵對齊本層既有支線。待層主審校"
human_curator: "@olivervvvv"
---

# 📜 支線任務：少了一行的鎖閘令

> 公告牆上那張令，全城看了幾百年。沒有人發現它的下緣是裁過的。

本檔讀取 [`world-flags.yaml`](./world-flags.yaml) 的 `flag_f046_sluice_schedule_kept` 與 `flag_f046_gates_forced_open`，完成時寫入玩家個人旗標 `flag_f046_order_restored`；不改變水位、物價與 Boss 戰條件。

## 1. 劇情核心與情感張力（Synopsis & Stakes）

主線抉擇之後，三座水閘不再是鎖死的，城主府的鎖閘令等於被人推翻了。城主寧知秋召見攻略組，問的不只是「誰准你們開的」，她還拿出一本存根簿 — 公告牆上那張令，比存根短了一行。

**資訊差**：全城都以為先人立的規矩是「永遠不准開」。真正的原文是：

> 三閘鎖閉，不得擅開。
> 待谷中修復，先告而後行，復舊規。

鎖閘本來只是暫時的。第一任城主的繼任者裁掉了第二行，因為留著它，就得向人解釋「舊規」是什麼、那一夜為什麼沒有「先告」 — 也就得承認砸閘的是自家人。

**人性代價**：少了一行字，霍廣白等了四十年，工坊恨了園子幾百年。把字補回去很容易；要不要說出是誰裁的，才是知秋真正請玩家幫她決定的事。

## 2. 觸發條件與感官開場（Trigger & Sensory Opening）

- **觸發**：主線任一結局寫入後，城主府的差役在中央廣場叫住玩家；或玩家自行前往城主府。
- **感官開場**：城主府正堂沒有生火，青磚地涼得透過鞋底。空氣裡只有墨和舊紙的味道。案後的人先把玩家遞上的公文翻到最底，看了最後一行，才抬頭。
  - `flag_f046_sluice_schedule_kept` 成立：「誰准你們開的？」停了一下，又問：「有先告訴谷裡嗎？」
  - `flag_f046_gates_forced_open` 成立：「谷裡的帳，誰來賠？」她把工坊的損失清單推過來，要玩家念完。

## 3. 分幕劇本與有代價的分支矩陣（Scenes & Meaningful Branches）

### 第一幕：騎縫印

知秋讓玩家把公告牆上的鎖閘令取下，與存根簿並排。兩張紙的騎縫印只對得上上半截；令的下緣纖維整齊，是刀裁的，不是撕的。她說：「我十九年前就看見了。我沒有查。」

當年的令一式三份：公告牆一份、存根一份、送往湯淬谷工坊一份。存根簿只記了行數，沒有抄內文。只剩工坊那份可能是完整的。

### 第二幕：工坊的抄件

到湯淬谷淬火工坊找鐵匠頭。沒有人記得什麼抄件，但工坊有一只裝淬火帳冊的老木箱，箱底襯著一張發硬的舊紙。取得方式依世界狀態而定：

- **守舊規的世界**：木箱就在帳房。鐵匠頭要玩家先幫忙把當次放水前的淬火池清空（搬運與扳閘，約 5 分鐘），清完才肯拆箱底：「先做事，再看紙。」
- **砸開閘門的世界**：木箱被泥水沖到下游淤塞的廢渠（乾渠）裡。玩家要沿渠清淤找箱子，途中有竹鼠群。箱子找到時鐵匠頭不說謝，只說：「紙還在。算你們運氣好。」淹水的 3 天內與退水後都能進行。

紙上是完整的兩行。鐵匠頭看不懂第二行為什麼重要，玩家可以解釋給他聽：從一開始，谷裡就該先收到通知。

### 第三幕：補上那一行

玩家把抄件帶回城主府。知秋看了很久，然後把筆遞給玩家，問這一行該怎麼補。二擇一，選定後不可更改：

- **分支 A — 公開補貼**：令補回全文，旁邊另貼一張告示，寫明當年誰砸了閘、誰裁了令。
  - **代價**：寧家的名聲由她來扛。告示貼出後，公告牆前有人議論、有人朝城主府的門扔爛菜葉。她不撤告示，也不派人趕。
  - **收穫**：鐵匠頭與霍廣第一次一起走進城主府。玩家得到「鎖閘令全文拓本」。
- **分支 B — 只補字，不說明**：令補回全文，不提是誰裁的。城裡以為是修訂公告，沒有人議論。
  - **代價**：霍廣讀完，用竹竿敲兩下地：「字補上了，話沒說。」他沒有走進城主府。
  - **收穫**：知秋多付一筆酬金。她把錢推過來時沒有看玩家。

### 第四幕：餘韻

- **守舊規的世界**：新令讓舊規有了正式的名分。每次放水前，城主府的公告牆會先貼出時刻。
- **砸開閘門的世界**：閘門修不回來，「先告而後行」改用在別的地方：園子的水位有變化時，城主府派人先去谷裡報信。工坊三天的損失由城主府編入當季支出。
- 兩個分支裡，知秋都把霍廣歷年的呈文全數批了，日期寫同一天。之後她走過公告牆，不再停下來。

## 4. 世界狀態變更、獎勵與跨層伏筆（World Flags & Ripple Effects）

- **寫入狀態旗標**：`flag_f046_order_restored`（每位玩家各自記錄，兩個分支都寫入）。水位、物價、待晴亭、Boss 戰條件一律照主線結局，不因本支線改變。
- **任務內狀態**：完成後記錄 `quest-f046-locked-sluice-order = completed` 與 `amend_method`，供寧知秋、霍廣、鐵匠頭調整對話。
- **合規獎勵**（Act V 經濟帶內，不發裝備）：
  - 分支 A：6,000 Col、「鎖閘令全文拓本」（道具，無戰鬥數值，可掛於住宅牆面）。
  - 分支 B：8,000 Col，沒有拓本。
  - EXP：兩分支相同，里程碑保底，約當 Lv.63 升級所需的 2%（與本層其他支線一致）。
- **跨層伏筆**：無。

## 5. 狀態機規格（State Machine）

```yaml
quest_state_machine:
  quest_id: "quest-f046-locked-sluice-order"
  initial_state: "S0_locked"
  reads_flags: ["flag_f046_sluice_schedule_kept", "flag_f046_gates_forced_open"]
  variables:
    copy_found: false
    amend_method: null       # null / public_notice / text_only
  states:
    - id: "S0_locked"
      note: "主線尚未完成"
    - id: "S1_summoned"
      note: "主線任一結局寫入；可到城主府見寧知秋"
    - id: "S2_seal_compared"
      note: "比對騎縫印，得知令少了一行，工坊可能留有抄件"
    - id: "S3_copy_search"
      note: "到湯淬谷工坊找木箱；做法依世界旗標不同"
    - id: "S4_order_returned"
      note: "持抄件回城主府，選擇補令方式"
    - id: "E_completed"
      terminal: true
      outcome_event: "quest_f046_locked_sluice_order"
      flag_note: "world_flag.flag_f046_order_restored = true（宣告見 frontmatter）"
  transitions:
    - from: "S0_locked"
      to: "S1_summoned"
      when: "flag_f046_sluice_schedule_kept 或 flag_f046_gates_forced_open 為 true"
    - from: "S1_summoned"
      to: "S2_seal_compared"
      when: "與寧知秋對話，並將公告牆上的令與存根簿並排比對"
    - from: "S2_seal_compared"
      to: "S3_copy_search"
      when: "抵達湯淬谷淬火工坊並與鐵匠頭對話"
    - from: "S3_copy_search"
      to: "S4_order_returned"
      when: "copy_found = true（守舊規：協助清空淬火池後拆開箱底；砸閘：自下游廢渠清淤尋回木箱）"
    - from: "S4_order_returned"
      to: "E_completed"
      when: "amend_method 選定並經系統確認"
  point_of_no_return:
    - state: "E_completed"
      reason: "補令方式選定後公告即貼出，不可改選"
  failure_and_rollback:
    - in: "S3_copy_search"
      failure: "廢渠清淤途中隊伍全員 HP 歸零被強制傳回藏春城"
      rollback: "已清通的渠段保留，留在 S3"
    - in: "any_non_terminal"
      failure: "玩家擱置支線"
      rollback: "無時限；不影響主線結果與 Boss 戰"
```

## 6. 因果檢核

- **為什麼主線裡沒人提到第二行**：公告牆上看不到，存根只記行數，抄件被工坊拿去襯箱底。霍廣知道舊規，但不知道令上原本寫著要恢復舊規。
- **為什麼知秋不自己去找**：她一派人去工坊問，就等於承認令有問題。她需要一個不屬於城主府、也不屬於工坊的人。
- **為什麼要等主線完成**：主線之前，令還有效，她沒有理由翻案；主線把閘動了，令成了空文，她才非面對不可。
