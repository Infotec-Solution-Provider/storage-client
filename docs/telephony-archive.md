# Acervo telefônico Delphi em homologação

O processo de acervo possui catálogo e porta próprios. A API entrega somente os WAV e MP3 indexados e recebe chamadas diretas do Customers por interface privada. Use uma conta de serviço com leitura do acervo e escrita apenas no diretório privado do catálogo.

## Preparação

1. Confirme com o responsável o valor efetivo de `parametros.LOCAL_GRAVACAO`, o compartilhamento ou a pasta local do Delphi e o intervalo autorizado. Em compartilhamentos Windows, passe o caminho UNC e confirme a leitura com a conta que executará o processo. A unidade mapeada na sessão interativa pode estar invisível para a conta de serviço.
2. Configure o checkout isolado conforme as variáveis de acervo em `.env.example`. Use caminho absoluto para a pasta e o SQLite. Ponha o SQLite fora da raiz Delphi. Gere uma credencial dedicada com pelo menos 32 caracteres e limite a porta ao IP privado do Customers de homologação.
3. No checkout isolado, execute `npm ci`, `npm run build` e `npm run archive:db:deploy`. A migração usa apenas o SQLite do acervo.
4. Execute `npm run archive:index -- --dry-run` sob a conta de serviço. O relatório mostra totais, período, formatos, cópias idênticas, colisões de metadados e indisponibilidades. Confirme as convenções das pastas de operador e uma amostra de WAV/MP3 antes de publicar o inventário.
5. Execute `npm run archive:index` e inicie `npm run archive:start`. Na instalação supervisionada, use um serviço Windows separado com diretório de trabalho no checkout isolado e entrypoint `dist/telephony-archive/app.js`. Confirme que a conta tem acesso ao Node, ao checkout, ao SQLite e à raiz aprovada.

O inventário extrai o horário civil dos nomes conhecidos do Delphi e usa a data de modificação quando o nome não comprova o horário da chamada. O uso dessa data fica sinalizado no metadado. Arquivos com o mesmo operador, código de cliente e segundo, mas conteúdo diferente, ficam marcados como ambíguos. Cópias idênticas são contabilizadas separadamente no relatório.

## Reindexação e operação

Execute `npm run archive:index` sempre que a Operação atualizar o acervo. Arquivos inalterados reaproveitam validação e hash. A substituição do catálogo é transacional e uma falha de leitura de diretório preserva o inventário anterior. Links e junctions abaixo da raiz são ignorados. Um arquivo removido ou alterado retorna 404 até a atualização do catálogo.

O Customers consulta `GET /api/telephony-archive/inventory` com `from` inclusivo e `to` exclusivo no formato `YYYY-MM-DD`. A ordenação é decrescente por `localAt` e `id`. Pode retomar via `cursor` ou pelo par `beforeLocalAt` e `beforeId`. A leitura de metadados e áudio usa respectivamente `/files/:id/meta` e `/files/:id` nesse prefixo. O áudio aceita um intervalo HTTP `Range`. Todas as rotas exigem a credencial do acervo. O catálogo fica indisponível até a primeira indexação publicada.

Para reverter o piloto, interrompa o serviço de acervo e restaure o executável e a configuração anteriores do conector, conforme o ponto de reversão da entrega. Preserve o catálogo local e os originais do Delphi.
