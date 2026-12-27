// CDNで読み込むBootstrap。CSPでは、このバージョンのファイルだけを許可する。
// 版を上げるときはintegrityも計算し直すこと: curl -s <URL> | openssl dgst -sha384 -binary | openssl base64 -A
export const BOOTSTRAP = 'https://cdn.jsdelivr.net/npm/bootstrap@5.3.9/'
export const BOOTSTRAP_ICONS = 'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.13.2/'

export const Bootstrap = () => (
  <>
    <link
      rel="stylesheet"
      href={`${BOOTSTRAP}dist/css/bootstrap.min.css`}
      integrity="sha384-yEPZ7jP9S0QKiUQ0m3jjsO4ProIW7wvR9gXkI7JOGa2XVsw53Yke2bsdkBbjmmiX"
      crossorigin="anonymous"
    />
    <link
      rel="stylesheet"
      href={`${BOOTSTRAP_ICONS}font/bootstrap-icons.min.css`}
      integrity="sha384-nWN3KqaaVcbEsCjLSV+2jMjh62Iny/+mN3srM8TZeM8N6aj7eDl5wwYggjAJ4/sJ"
      crossorigin="anonymous"
    />
  </>
)
