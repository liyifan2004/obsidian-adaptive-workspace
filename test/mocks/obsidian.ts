/**
 * Obsidian 的最小测试桩。
 *
 * 只提供设置页与测试需要的形状 —— 不是完整模拟。
 *
 * 它**记录**每个设置行的名字与挂载的控件，这样测试才能断言
 * 「声明式路径与命令式路径产出的行集合一致」——
 * 这正是双轨改造最该守住的不变量（两份 UI 漂移是这类改造最大的坑，
 * 而且它在 Obsidian 里不会报错，只表现为「少了一项设置」）。
 */

/** 所有被创建出来的 Setting 行 —— 测试用来断言两条渲染路径的一致性。 */
export const __createdSettings: Setting[] = [];

/**
 * 所有被创建出来的元素（tag / 文本 / 类名），跨元素收集。
 *
 * 每个元素自己的 `__created` 只记它**直接**创建的子节点 ——
 * 标题画在 controlEl 里、内容画在更深的容器里，
 * 断言「页面上有哪些标题」需要跨容器边界收集全部可见文字。
 *
 * 没有它就查不出「某段说明文字只存在于一条渲染路径」这类缺陷 ——
 * 说明段落是 createEl("p", …) 画出来的，不进 Setting 桩的记录。
 */
export const __created: Array<{ tag: string; text: string; cls: string }> = [];

/** 所有经过 `setIcon` 渲染的 lucide 图标名（断言「不用文本字符当图标」）。 */
export const __icons: string[] = [];

/** 创建过的 Notice（撤销通知等）。 */
export const __notices: Notice[] = [];

/** Obsidian 的 createFragment：返回可挂子节点的桩。 */
export function createFragment(callback?: (fragment: DocumentFragment) => void): DocumentFragment {
  const fragment = makeStubElement();
  callback?.(fragment as unknown as DocumentFragment);
  return fragment as unknown as DocumentFragment;
}

// Obsidian 把 createFragment 暴露为全局函数；测试里挂到 globalThis。
(globalThis as Record<string, unknown>)["createFragment"] = createFragment;

/** Obsidian 的 setIcon：记录图标名，给元素挂上标记类。 */
export function setIcon(parent: HTMLElement, iconId: string): void {
  __icons.push(iconId);
  parent.addClass("svg-icon");
  parent.addClass(`aw-icon-${iconId}`);
}

/** 清空全局记录（测试之间互不干扰）。 */
export function __resetCreated(): void {
  __created.length = 0;
}

/**
 * 造一个「什么都不做但什么方法都有」的元素桩。
 *
 * 设置页会 createEl / createDiv / createSpan / setAttribute / addClass ……
 * 全部都要有，否则测试会因为桩不完整而失败 ——
 * 那种失败是**桩的问题**，不是被测代码的问题。
 *
 * ## 为什么它要跟踪子节点
 *
 * Obsidian 的 `Setting` 结构是 `settingEl > (infoEl, controlEl)`。
 * `settingEl.empty()` 会把子节点一起清掉 —— 之后往 `controlEl` 画的内容
 * **不会出现在页面上**。
 *
 * 这种「容器已脱离 DOM」的错误在纯方法级 mock 里查不出来
 * （每个属性都是独立对象，互相不知道关系）。
 * 所以这里让 `empty()` 真的把子节点标记为「已清空」。
 */
export function makeStubElement(): HTMLElement {
  const el: Record<string, unknown> = {
    setAttribute: () => undefined,
    getAttribute: () => null,
    addClass: (...classes: string[]) => {
      for (const c of classes) {
        if (/\s/.test(c)) {
          throw new Error(`InvalidCharacterError: class token "${c}" contains whitespace`);
        }
        const list = el.__classes as string[];
        if (!list.includes(c)) list.push(c);
      }
    },
    removeClass: (...classes: string[]) => {
      const list = el.__classes as string[];
      for (const c of classes) {
        const index = list.indexOf(c);
        if (index >= 0) list.splice(index, 1);
      }
    },
    toggleClass: () => undefined,
    hasClass: (c: string) => (el.__classes as string[]).includes(c),
    setText: (text?: string) => {
      el.__text = text ?? "";
      return el;
    },
    getText: () => el.__text ?? "",
    appendChild: () => el,
    remove: () => undefined,
    detach: () => undefined,
    scrollTop: 0,
    isConnected: true,
    isShown: () => true,
    empty: () => {
      // 清空自己：子节点一并失效（模拟真实 DOM 的 empty() 语义）
      for (const child of el.__children as unknown[]) {
        (child as { __detached?: boolean }).__detached = true;
      }
      (el.__children as unknown[]).length = 0;
      // 重建内容后滚动位置归零（真实容器替换全部子节点时的行为）。
      (el as Record<string, unknown>).scrollTop = 0;
      // 记下「这个容器被清空过」—— Setting 用它来发现
      // 「标题行的 infoEl 被清掉 → 标题从页面上消失」这类缺陷。
      (el as unknown as { __emptied?: boolean }).__emptied = true;
    },
    querySelector: (selector: string) => {
      if (!selector.startsWith(".")) return null;
      const cls = selector.slice(1);
      const matches = (child: Record<string, unknown>): boolean => {
        const classes = (child.__classes as string[] | undefined) ?? [];
        if (classes.includes(cls)) return true;
        const created = (child.__created as Array<{ cls?: string }> | undefined) ?? [];
        return created.some((entry) => (entry.cls ?? "").split(/\s+/).includes(cls));
      };
      const search = (node: Record<string, unknown>): unknown => {
        for (const child of (node.__children as Array<Record<string, unknown>>) ?? []) {
          if (matches(child)) return child;
          const nested = search(child);
          if (nested) return nested;
        }
        return null;
      };
      return search(el);
    },
    querySelectorAll: () => [],
    addEventListener: (type: string, listener: (...args: unknown[]) => unknown) => {
      const listeners = (el.__listeners as Record<string, Array<(...args: unknown[]) => unknown>>) ?? {};
      el.__listeners = listeners;
      (listeners[type] ??= []).push(listener);
    },
    removeEventListener: () => undefined,
    /** 测试用：触发该元素上登记的事件处理器。 */
    __trigger: (type: string, event?: unknown) => {
      const listeners = (el.__listeners as Record<string, Array<(...args: unknown[]) => unknown>>) ?? {};
      for (const listener of listeners[type] ?? []) {
        listener(event ?? { stopPropagation: () => undefined, preventDefault: () => undefined });
      }
    },
    focus: () => undefined,
    getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 }),
    style: {
      setProperty: () => undefined,
      removeProperty: () => undefined,
      getPropertyValue: () => "",
    },
    /** 子节点列表（测试用来判断某容器是否已被清空） */
    __children: [] as unknown[],
    /** 已挂到本元素上的 CSS 类名（addClass / removeClass 会真的改它）。 */
    __classes: [] as string[],
    /** 是否已被 empty() 脱离 */
    __detached: false,
    /**
     * 创建出来的元素记录（tag / 文本 / 类名）。
     *
     * 没有它就查不出「某段说明文字只存在于一条渲染路径」这类缺陷 ——
     * 说明段落是 createEl("p", …) 画出来的，不进 Setting 桩的记录。
     */
    __created: [] as Array<{ tag: string; text: string; cls: string }>,
  };

  /** 记录一个被创建出来的元素。 */
  const record = (tag: string, opts?: { text?: string; cls?: string }): HTMLElement => {
    const child = makeStubElement();
    const created = (child as unknown as {
      __created: Array<{ tag: string; text: string; cls: string }>;
    }).__created;
    created.push({
      tag,
      text: opts?.text ?? "",
      cls: opts?.cls ?? "",
    });
    __created.push({ tag, text: opts?.text ?? "", cls: opts?.cls ?? "" });
    // 挂到父节点，模拟真实 DOM 的父子关系。
    const children = el.__children as unknown[];
    children.push(child);
    return child;
  };

  el.createEl = (tag: string, opts?: { text?: string; cls?: string }) => record(tag, opts);
  el.createDiv = (opts?: { text?: string; cls?: string }) => record("div", opts);
  el.createSpan = (opts?: { text?: string; cls?: string }) => record("span", opts);
  return el as unknown as HTMLElement;
}

export class App {}

export class Plugin {}

export class Notice {
  messageEl: HTMLElement = makeStubElement();
  noticeEl: HTMLElement = this.messageEl;
  containerEl: HTMLElement = makeStubElement();
  constructor(
    public message: string | DocumentFragment,
    public timeout?: number,
  ) {
    __notices.push(this);
  }
  setMessage(message: string | DocumentFragment): this {
    this.message = message;
    return this;
  }
  hide(): void {
    /* noop */
  }
}

export class Modal {
  contentEl: HTMLElement = makeStubElement();
  titleEl: HTMLElement = makeStubElement();
  modalEl: HTMLElement = makeStubElement();
  scope = {};
  title = "";
  content = "";

  constructor(public app: App) {}

  open(): void {
    /* noop */
  }

  close(): void {
    /* noop */
  }

  setTitle(title: string): this {
    this.title = title;
    return this;
  }

  setContent(content: string): this {
    this.content = content;
    return this;
  }

  onOpen(): void {
    /* noop */
  }

  onClose(): void {
    /* noop */
  }
}

/** 官方 1.13+ 确认弹窗的最小测试桩。 */
export const __confirmationModals: ConfirmationModal[] = [];

export class ConfirmationModal extends Modal {
  buttonContainerEl: HTMLElement = makeStubElement();
  buttons: Array<{
    text: string;
    destructive: boolean;
    cta: boolean;
    cancel: boolean;
    initialFocus: boolean;
    onClick?: () => unknown;
  }> = [];
  cancelText: string | null = null;

  constructor(app: App) {
    super(app);
    __confirmationModals.push(this);
  }

  addClass(cls: string): this {
    this.modalEl.addClass(cls);
    return this;
  }

  addCheckbox(_label: string, _cb: (value: boolean) => unknown): this {
    return this;
  }

  addButton(cb: (btn: ConfirmationButton) => unknown): this {
    const state: {
      text: string;
      destructive: boolean;
      cta: boolean;
      cancel: boolean;
      initialFocus: boolean;
      onClick?: () => unknown;
    } = { text: "", destructive: false, cta: false, cancel: false, initialFocus: false };
    const btn: ConfirmationButton = {
      setButtonText: (text: string) => {
        state.text = text;
        return btn;
      },
      setDestructive: () => {
        state.destructive = true;
        return btn;
      },
      setCta: () => {
        state.cta = true;
        return btn;
      },
      setInitialFocus: () => {
        state.initialFocus = true;
        return btn;
      },
      setSecondary: () => btn,
      setCancel: () => {
        state.cancel = true;
        return btn;
      },
      onClick: (handler: () => unknown) => {
        state.onClick = handler;
        return btn;
      },
    };
    cb(btn);
    this.buttons.push(state);
    return this;
  }

  addCancelButton(text = "Cancel"): this {
    this.cancelText = text;
    return this;
  }
}

export interface ConfirmationButton {
  setButtonText(text: string): ConfirmationButton;
  setDestructive(): ConfirmationButton;
  setCta(): ConfirmationButton;
  setInitialFocus(): ConfirmationButton;
  setSecondary(): ConfirmationButton;
  setCancel(): ConfirmationButton;
  onClick(handler: () => unknown): ConfirmationButton;
}

export class SuggestModal<T> extends Modal {
  inputEl: HTMLInputElement = makeStubElement() as unknown as HTMLInputElement;
  resultContainerEl: HTMLElement = makeStubElement();
  limit = 100;
  emptyStateText = "No results found.";

  setPlaceholder(_placeholder: string): void {
    /* noop */
  }

  setInstructions(_instructions: unknown): void {
    /* noop */
  }

  getSuggestions(_query: string): T[] | Promise<T[]> {
    return [];
  }

  onNoSuggestion(): void {
    /* noop */
  }

  renderSuggestion(_item: T, _el: HTMLElement): void {
    /* noop */
  }

  onChooseSuggestion(_item: T, _evt: MouseEvent | KeyboardEvent): void {
    /* noop */
  }
}

export class ItemView {
  containerEl: HTMLElement = makeStubElement();
  contentEl: HTMLElement = makeStubElement();
  app = { workspace: { on: () => ({}) } };

  constructor(public leaf: unknown) {}

  registerEvent(_eventRef: unknown): void {
    /* noop */
  }

  getViewType(): string {
    return "";
  }

  async onOpen(): Promise<void> {
    /* noop */
  }

  async onClose(): Promise<void> {
    /* noop */
  }
}

export class Setting {
  /** 本行的显示名（setName 的入参）。 */
  name: string | undefined;
  /** 本行的描述（setDesc 的入参）。 */
  desc: string | undefined;
  /** 是否是分组标题（setHeading）。 */
  heading = false;
  /** 挂过的控件类型，按挂载顺序。 */
  controls: string[] = [];
  /** 附加按钮的个数。 */
  extraButtons = 0;
  /** controlEl —— 自定义渲染块用它当容器。 */
  controlEl: HTMLElement = makeStubElement();
  /** infoEl —— 名称与描述的容器。自定义块清它来去掉默认文案。 */
  infoEl: HTMLElement = makeStubElement();
  /** nameEl —— 名字所在的元素（徽标会挂在它下面）。 */
  nameEl: HTMLElement = makeStubElement();
  /** descEl —— 描述所在的元素。 */
  descEl: HTMLElement = makeStubElement();
  /** errorEl —— 1.13+ 的行内校验错误元素。 */
  errorEl: HTMLElement | null = null;
  /** settingEl —— 整行的容器。 */
  settingEl: HTMLElement = makeStubElement();
  /**
   * infoEl 有没有被清空过。
   *
   * **真实的 Obsidian 里 `nameEl` 是 `infoEl` 的子节点**
   * （构造函数的结构是 `infoEl > (nameEl, descEl)`），
   * 所以 `infoEl.empty()` 会把标题文字一起清掉 ——
   * 用户在页面上就看不到这一行的标题了。
   *
   * 2026-11-15 在真实 Obsidian 1.15.1 里实测过这一点。
   * 桩以前不建模这层父子关系，于是 `infoEl.empty()` 对标题毫无影响，
   * 「标题被清掉」这类缺陷对所有断言都隐形。
   */
  get infoElCleared(): boolean {
    return (this.infoEl as unknown as { __emptied?: boolean }).__emptied === true;
  }

  constructor(public el: unknown) {
    __createdSettings.push(this);
    // 模拟真实的父子结构：controlEl / infoEl 是 settingEl 的子节点。
    // 这样 `settingEl.empty()` 之后往 controlEl 画的内容会被标记为脱离，
    // 测试才能查出「画进了已失效的容器」这类缺陷。
    const children = (this.settingEl as unknown as { __children?: unknown[] }).__children;
    if (children) {
      children.push(this.infoEl, this.controlEl);
    }
    // infoEl 里再挂 nameEl / descEl —— 与真实 Obsidian 一致。
    const infoChildren = (this.infoEl as unknown as { __children?: unknown[] }).__children;
    if (infoChildren) {
      infoChildren.push(this.nameEl, this.descEl);
    }
    // 整行挂到传入的父容器上（真实 Obsidian 的行为）。
    // 不挂的话，父容器上看不到这一行 ——
    // 「说明段落画在哪个容器里」这类问题就查不出来。
    const parent = el as { __children?: unknown[] } | undefined;
    const parentChildren = parent?.__children;
    if (parentChildren) {
      parentChildren.push(this.settingEl);
    }
  }

  setName(name?: string): this {
    this.name = name;
    return this;
  }

  setDesc(desc?: string): this {
    this.desc = desc;
    return this;
  }

  setHeading(): this {
    this.heading = true;
    return this;
  }

  setTooltip(): this {
    return this;
  }

  setErrorMessage(message: string | null): this {
    if (message) {
      this.errorEl = makeStubElement();
      this.settingEl.addClass("is-invalid");
    } else {
      this.errorEl = null;
      this.settingEl.removeClass("is-invalid");
    }
    return this;
  }

  clear(): this {
    this.controlEl.empty();
    this.controls = [];
    this.errorEl = null;
    this.settingEl.removeClass("is-invalid");
    return this;
  }

  setClass(): this {
    return this;
  }

  setDisabled(): this {
    return this;
  }

  setValue(): this {
    return this;
  }

  setPlaceholder(): this {
    return this;
  }

  setCta(): this {
    return this;
  }

  addButton(cb?: (b: ButtonComponent) => void): this {
    this.controls.push("button");
    const button: ButtonComponent = {
      text: "",
      setButtonText: (text: string) => {
        button.text = text;
        return button;
      },
      setIcon: () => button,
      setTooltip: () => button,
      setCta: () => button,
      setDisabled: () => button,
      onClick: () => button,
    };
    cb?.(button);
    return this;
  }

  addToggle(cb?: (t: ToggleComponent) => void): this {
    this.controls.push("toggle");
    const toggle: ToggleComponent = {
      setValue: () => toggle,
      onChange: () => toggle,
      toggleEl: { setAttribute: () => undefined },
    };
    cb?.(toggle);
    return this;
  }

  addText(cb?: (t: TextComponent) => void): this {
    this.controls.push("text");
    const text = new TextComponent();
    cb?.(text);
    return this;
  }

  addDropdown(cb?: (d: DropdownComponent) => void): this {
    this.controls.push("dropdown");
    const dropdown: DropdownComponent = {
      selectEl: makeStubElement() as unknown as HTMLSelectElement,
      addOption: () => dropdown,
      addOptions: () => dropdown,
      setValue: () => dropdown,
      onChange: () => dropdown,
    };
    cb?.(dropdown);
    return this;
  }

  addExtraButton(cb?: (b: ExtraButtonComponent) => void): this {
    this.extraButtons += 1;
    this.controls.push("extraButton");
    const extra: ExtraButtonComponent = {
      setIcon: (icon: string) => {
        __icons.push(icon);
        return extra;
      },
      setTooltip: () => extra,
      setDisabled: () => extra,
      onClick: () => extra,
      extraSettingsEl: makeStubElement(),
    };
    cb?.(extra);
    return this;
  }
}

/** 按钮组件的最小形状。 */
export interface ButtonComponent {
  text: string;
  setButtonText(text: string): ButtonComponent;
  setIcon(icon: string): ButtonComponent;
  setTooltip(tooltip: string): ButtonComponent;
  setCta(): ButtonComponent;
  setDisabled(): ButtonComponent;
  onClick(fn: () => unknown): ButtonComponent;
}

/** 开关组件的最小形状。 */
export interface ToggleComponent {
  setValue(value: boolean): ToggleComponent;
  onChange(fn: (value: boolean) => unknown): ToggleComponent;
  toggleEl: { setAttribute(name: string, value: string): void };
}

/** 下拉组件的最小形状（既能被 Setting 桩写字面量，也能直接 new）。 */
export class DropdownComponent {
  selectEl: HTMLSelectElement = makeStubElement() as unknown as HTMLSelectElement;
  addOption(_value: string, _label: string): this {
    return this;
  }
  addOptions(_options: Record<string, string>): this {
    return this;
  }
  setValue(_value: string): this {
    return this;
  }
  onChange(_fn: (value: string) => unknown): this {
    return this;
  }
}

/** 文本输入组件的最小形状。 */
export class TextComponent {
  inputEl: HTMLInputElement = makeStubElement() as unknown as HTMLInputElement;
  setValue(_value: string): this {
    return this;
  }
  onChange(_fn: (value: string) => unknown): this {
    return this;
  }
}

/** 附加按钮组件的最小形状。 */
export class ExtraButtonComponent {
  extraSettingsEl: HTMLElement;
  constructor(containerEl?: HTMLElement) {
    this.extraSettingsEl = containerEl ? containerEl.createDiv({ cls: "clickable-icon extra-setting-button" }) : makeStubElement();
  }
  setIcon(icon: string): this {
    __icons.push(icon);
    return this;
  }
  setTooltip(_tooltip: string): this {
    return this;
  }
  setDisabled(_disabled?: boolean): this {
    return this;
  }
  onClick(_fn: () => unknown): this {
    return this;
  }
}

export class PluginSettingTab {
  containerEl: HTMLElement = makeStubElement();

  constructor(public app: App, public plugin: Plugin) {}

  display(): void {
    /* noop */
  }

  /** 1.13+ 的声明式刷新 API。 */
  update(): void {
    /* noop */
  }

  /** 1.13+ 的声明式定义 API。基类没有具体实现，桩里返回空数组。 */
  getSettingDefinitions(): unknown[] {
    return [];
  }

  getControlValue(_key: string): unknown {
    return undefined;
  }

  setControlValue(_key: string, _value: unknown): void | Promise<void> {
    /* noop */
  }
}

/**
 * Obsidian 的运行时特性探测。
 *
 * 桩里默认返回 false —— 也就是「假装跑在 1.13 以下」，
 * 这样命令式路径是默认被测的那条。
 * 测试需要 1.13+ 分支时用 {@link __setApiVersion} 切换。
 */
export function requireApiVersion(_version: string): boolean {
  return currentApiVersion;
}

let currentApiVersion = false;

/** 切换 requireApiVersion 的返回值（测试用）。 */
export function __setApiVersion(value: boolean): void {
  currentApiVersion = value;
}
