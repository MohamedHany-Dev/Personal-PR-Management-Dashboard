import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';

import { App } from '../app';
import { routes } from '../app.routes';
import { Backend } from '../core/backend/backend';
import { FakeBackend } from '../core/backend/fake-backend';
import { Clock } from '../core/clock';
import { Startup } from '../core/startup';
import { AvatarStore } from '../core/stores/avatars.store';
import { HistoryStore } from '../core/stores/history.store';
import { Widget } from '../widget/widget';
import { NOW } from './fixtures';

type Name = string | RegExp;

/** The whole window on a fake backend, used the way a person does: by what is written on it. */
export class AppDriver {
  private constructor(
    readonly backend: FakeBackend,
    private readonly fixture: ComponentFixture<App | Widget>,
  ) {}

  static async open(path: string, prepare: (backend: FakeBackend) => void = () => {}): Promise<AppDriver> {
    Element.prototype.scrollIntoView ??= () => {}; // jsdom has no layout, so it leaves this out
    const backend = new FakeBackend();
    prepare(backend);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        { provide: Backend, useValue: backend },
        { provide: Clock, useValue: { now: signal(NOW) } },
      ],
    });
    const starts = [
      TestBed.inject(Startup).run(),
      TestBed.inject(AvatarStore).start(),
      TestBed.inject(HistoryStore).start(),
    ];
    await Promise.all(starts);
    const driver = new AppDriver(backend, TestBed.createComponent(App));
    await TestBed.inject(Router).navigateByUrl(path);
    await driver.settle();
    return driver;
  }

  static async openWidget(prepare: (backend: FakeBackend) => void): Promise<AppDriver> {
    const backend = new FakeBackend();
    prepare(backend);
    TestBed.configureTestingModule({
      providers: [
        { provide: Backend, useValue: backend },
        { provide: Clock, useValue: { now: signal(NOW) } },
      ],
    });
    await TestBed.inject(Startup).run();
    const driver = new AppDriver(backend, TestBed.createComponent(Widget));
    await driver.settle();
    return driver;
  }

  get window(): HTMLElement {
    return this.fixture.nativeElement;
  }
  get main(): HTMLElement {
    return this.window.querySelector('main')!;
  }
  get navigation(): HTMLElement {
    return this.window.querySelector('nav')!;
  }
  get heading(): string {
    return text(this.main.querySelector('h1')!);
  }
  get path(): string {
    return TestBed.inject(Router).url;
  }

  button(name: Name, within: ParentNode = this.window): HTMLButtonElement {
    return this.the('button', name, within);
  }
  link(name: Name, within: ParentNode = this.window): HTMLAnchorElement {
    return this.the('a[href]', name, within);
  }
  /** An input, a text area or a choice, by its label. */
  field<T extends HTMLElement = HTMLInputElement>(name: Name, within: ParentNode = this.window): T {
    return this.the('input, textarea, select', name, within);
  }
  /** A labelled part of the page, or null when it is not there. */
  region(name: Name): HTMLElement | null {
    return named('section, aside, [role="group"], fieldset, form', name, this.window)[0] ?? null;
  }
  has(selector: 'button' | 'link' | 'field', name: Name, within: ParentNode = this.window): boolean {
    const css = { button: 'button', link: 'a[href]', field: 'input, textarea, select' }[selector];
    return named(css, name, within).length > 0;
  }

  /** The rows of the pull request list. */
  get rows(): HTMLElement[] {
    return [...this.main.querySelectorAll<HTMLElement>('tbody tr')];
  }
  /** The titles in the pull request list, from top to bottom. */
  get titles(): string[] {
    return this.rows.map((row) => text(row.querySelector('th button')!));
  }
  row(title: string): HTMLElement {
    return this.rows.find((row) => text(row.querySelector('th button')!) === title)!;
  }

  async click(element: HTMLElement): Promise<void> {
    element.focus();
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await this.settle();
  }
  async type(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await this.settle();
  }
  async choose(field: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await this.settle();
  }
  /** Presses a key wherever the focus is. Like a browser, Enter also activates a button or link. */
  async press(key: string): Promise<void> {
    const target = document.activeElement ?? document.body;
    const goesOn = target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    if (goesOn && key === 'Enter' && target.matches('button, a[href]')) (target as HTMLElement).click();
    await this.settle();
  }
  async leave(field: HTMLElement): Promise<void> {
    field.blur();
    await this.settle();
  }
  async settle(): Promise<void> {
    await this.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    await this.fixture.whenStable();
  }

  private the<T extends HTMLElement>(selector: string, name: Name, within: ParentNode): T {
    const found = named<T>(selector, name, within);
    if (found.length !== 1) {
      const there = [...within.querySelectorAll(selector)].map(nameOf).join(' | ');
      throw new Error(`${found.length} matches for ${selector} named ${name}. There is: ${there}`);
    }
    return found[0];
  }
}

/** What is written on an element, on one line. Leaves out what screen readers skip. */
export function text(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function named<T extends HTMLElement>(selector: string, name: Name, within: ParentNode): T[] {
  return [...within.querySelectorAll<T>(selector)].filter((element) => {
    const actual = nameOf(element);
    return typeof name === 'string' ? actual === name : name.test(actual);
  });
}

function nameOf(element: Element): string {
  const ownLabel = element.getAttribute('aria-label');
  if (ownLabel) return ownLabel;
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) return text(document.getElementById(labelledBy)!);
  const labels = (element as HTMLInputElement).labels;
  if (labels?.length) return [...labels].map(text).join(' ');
  if (element.matches('fieldset')) return text(element.querySelector('legend') ?? element);
  return text(element);
}
