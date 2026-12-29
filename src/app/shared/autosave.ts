import { Directive, ElementRef, OnDestroy, OnInit, inject, input, output } from '@angular/core';

/** Long enough not to save every letter, short enough not to be noticed. */
const PAUSE = 400;

/**
 * Saves a text field a moment after the typing stops, when the field is left,
 * and when it disappears. The text is set once: what comes in from elsewhere
 * later never replaces what someone is typing.
 */
@Directive({
  selector: '[appAutosave]',
  host: { '(input)': 'typed()', '(blur)': 'flush()' },
})
export class Autosave implements OnInit, OnDestroy {
  readonly initial = input.required<string>({ alias: 'appAutosave' });
  readonly saved = output<string>();

  private readonly field = inject<ElementRef<HTMLInputElement | HTMLTextAreaElement>>(ElementRef).nativeElement;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastSaved = '';

  ngOnInit() {
    this.lastSaved = this.initial();
    this.field.value = this.lastSaved;
  }

  ngOnDestroy() {
    this.flush();
  }

  protected typed() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), PAUSE);
  }

  protected flush() {
    clearTimeout(this.timer);
    if (this.field.value === this.lastSaved) return;
    this.lastSaved = this.field.value;
    this.saved.emit(this.lastSaved);
  }
}
