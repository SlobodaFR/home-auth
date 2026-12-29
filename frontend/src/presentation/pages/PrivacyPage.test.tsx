import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import App from '../App';

function renderAt(path: string): string {
  // No AuthProvider on purpose: the page must not depend on a session.
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe('/confidentialite', () => {
  it('is public and says what the Google access allows', () => {
    const html = renderAt('/confidentialite');

    expect(html).toContain('Confidentialité');
    expect(html).toContain('la liste des agendas');
    expect(html).toContain('créer, modifier ou supprimer');
    expect(html).toContain(
      'href="https://developers.google.com/terms/api-services-user-data-policy"',
    );
    expect(html).toContain('href="https://myaccount.google.com/connections"');
  });

  it('describes the personal accounts and how to remove the access', () => {
    const html = renderAt('/confidentialite');

    expect(html).toContain('Ton compte Google personnel');
    expect(html).toContain('chaque membre peut relier son propre compte');
    expect(html).toContain('dans l&#x27;application elle-même');
    expect(html).toContain('quittes la famille');
  });

  it('is linked from the sign-in page', () => {
    expect(renderAt('/login')).toContain('href="/confidentialite"');
  });
});
