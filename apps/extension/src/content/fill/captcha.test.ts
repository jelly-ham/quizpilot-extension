import { beforeEach, describe, expect, it } from 'vitest';
import { mount, testLayout } from '../../test/dom';
import { findCaptcha } from './captcha';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('findCaptcha', () => {
  it('finds a visible GeeTest box', () => {
    mount(`<div class="geetest_panel" width="320" height="400"><div>请完成下方验证</div></div>`);
    expect(findCaptcha(document, testLayout)).toBe('geetest_panel');
  });

  it('ignores hidden and tiny challenge stubs', () => {
    mount(`
      <div class="geetest_holder" hidden width="320" height="400"></div>
      <div id="captcha-badge" width="20" height="10"></div>`);
    expect(findCaptcha(document, testLayout)).toBeNull();
  });

  it('ignores the invisible reCAPTCHA badge but finds a reCAPTCHA challenge', () => {
    mount(`
      <div class="grecaptcha-badge" width="256" height="60">
        <div class="grecaptcha-logo"><iframe title="reCAPTCHA" width="256" height="60"
          src="https://www.google.com/recaptcha/api2/anchor?k=x&size=invisible"></iframe></div>
      </div>`);
    expect(findCaptcha(document, testLayout)).toBeNull();
    // Inline badge: the site's own container takes the badge's size.
    mount(`
      <div class="g-recaptcha" data-size="invisible" data-badge="inline" width="256" height="60">
        <div class="grecaptcha-badge" width="256" height="60"></div>
      </div>`);
    expect(findCaptcha(document, testLayout)).toBeNull();
    // A challenge still counts while the badge is on the page.
    mount(`
      <div class="grecaptcha-badge" width="256" height="60"></div>
      <iframe title="recaptcha challenge expires in two minutes" width="400" height="580"
        src="https://www.google.com/recaptcha/api2/bframe?k=x"></iframe>`);
    expect(findCaptcha(document, testLayout)).toBe('iframe');
  });

  it('finds a verification dialog by its text', () => {
    mount(`<div role="dialog">安全验证：请拖动滑块完成拼图</div>`);
    expect(findCaptcha(document, testLayout)).toContain('安全验证');
  });

  it('is quiet on an ordinary quiz page', () => {
    mount(`<div class="question">1. 2 + 2 = ?</div><div class="modal">答题规则</div>`);
    expect(findCaptcha(document, testLayout)).toBeNull();
  });
});
