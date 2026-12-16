# Contagem cega de inventário

App de celular para contagem cega de estoque por leitura de código de barras, com painel do supervisor.
As contagens viram o script de UPDATE da `PCINVENTROT` (rotina 1147 do WinThor) que o consultor roda.

- `index.html`: app do conferente (celular). Funciona offline e envia as leituras quando há sinal.
- `painel.html`: painel do supervisor (computador). Carga, conferentes, inventários, comparação, recontagem e exportação.
- `supabase/schema.sql`: banco (tabelas, regras de acesso e funções).

O repositório não guarda dados da empresa. Produtos e contagens ficam no Supabase.

## Configuração (uma vez)

1. Crie uma conta gratuita em <https://supabase.com> e um projeto (região São Paulo).
2. No projeto, abra **SQL Editor**, cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**.
3. Em **Authentication > Users > Add user**, crie o usuário do supervisor (e-mail e senha).
4. Em **Authentication > Sign In / Providers**, desligue **Allow new users to sign up**.
5. Em **Project Settings > API**, copie a **Project URL** e a chave **anon public** para `config.js`.
6. Publique a pasta no GitHub Pages (Settings > Pages > Deploy from a branch > `main` / root).

## Uso

1. Painel > **Carga WinThor**: importe o arquivo `carga_winthor_AAAA-MM-DD.json` (gerado da rotina 860).
2. Painel > **Conferentes**: cadastre os nomes (matrícula WinThor é opcional; se tiver, vai para `CODFUNCCONTn`).
3. Monte o inventário na 1147 e anote o NUMINVENT.
4. Painel > **Inventários**: crie um por depósito/indústria, informe o NUMINVENT, escolha usuário 1 e 2 e clique em **Iniciar contagem**.
5. Conferentes abrem o link no celular, tocam em **Adicionar à tela inicial**, escolhem o inventário e o próprio nome.
6. Quando os dois encerram: **Comparar**. Se houver divergência, escolha o recontador e **Libere a recontagem**.
7. Com tudo conferido, baixe o **Script de UPDATE**, os consolidados, as leituras e o arquivo **A CADASTRAR** para o consultor.

## Regras

- Ninguém no celular vê saldo do sistema, total por produto nem a contagem do colega.
- Usuário 1 grava QT1, usuário 2 grava QT2, recontagem grava QT3. Tolerância zero.
- Leitura de DUN conta caixas; de EAN conta unidades. O app converte para a unidade de estoque.
- Código não encontrado pode ser contado como **A CADASTRAR** (fica fora do UPDATE).
- Produtos da carga sem nenhuma leitura entram com 0.

Leitor de código de barras: [html5-qrcode](https://github.com/mebjas/html5-qrcode) (Apache 2.0), em `vendor/`.
