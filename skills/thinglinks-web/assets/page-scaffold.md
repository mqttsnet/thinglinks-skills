# 页面脚手架(标准 IoT 列表 + 编辑页)

复制改名即用。一个实体页三件套:**api**(接口)→ **`<entity>.data.tsx`**(schema)→ **`index.vue`**(列表)+ **`Edit.vue`**(模态)。命名/放置见 `references/conventions.md`,组件见 `references/ui-components.md`,接口范式见 `references/api-request.md`。占位用 `<...>` 标注,落地按真实枚举/路径核对。

## 1. api —— `src/api/iot/<域>/<entity>.ts`

与 `api/iot/link/group/deviceGroupRel.ts` 同一写法(范式说明见 `references/api-request.md`):

```ts
import { defHttp } from '/@/utils/http/axios';
import { RequestEnum } from '/@/enums/httpEnum';
import { ServicePrefixEnum } from '/@/enums/commonEnum';
import type { AxiosRequestConfig } from 'axios';
import { PageParams, PageResult } from '/@/api/model/baseModel';
import { <Entity>SaveVO, <Entity>UpdateVO, <Entity>ResultVO, <Entity>PageQuery } from './model/<entity>Model';

const MODULAR = '<entity>'; // = 后端 Controller 的 @RequestMapping
const ServicePrefix = ServicePrefixEnum.LINK; // 按服务选:LINK / RULE / VIDEO / BASE …

export const Api = {
  Page: { url: `${ServicePrefix}/${MODULAR}/page`, method: RequestEnum.POST } as AxiosRequestConfig,
  Detail: { url: `${ServicePrefix}/${MODULAR}/detail`, method: RequestEnum.GET } as AxiosRequestConfig,
  Save: { url: `${ServicePrefix}/${MODULAR}`, method: RequestEnum.POST } as AxiosRequestConfig,
  Update: { url: `${ServicePrefix}/${MODULAR}`, method: RequestEnum.PUT } as AxiosRequestConfig,
  Delete: { url: `${ServicePrefix}/${MODULAR}`, method: RequestEnum.DELETE } as AxiosRequestConfig,
};

export const page = (params: PageParams<<Entity>PageQuery>) =>
  defHttp.request<PageResult<<Entity>ResultVO>>({ ...Api.Page, params });
export const detail = (id: string) =>
  defHttp.request<<Entity>ResultVO>({ ...Api.Detail, params: { id } });
// 非 GET 只传 params 时,拦截器会把 params 当请求体发送
export const save = (params: <Entity>SaveVO) => defHttp.request<<Entity>ResultVO>({ ...Api.Save, params });
export const update = (params: <Entity>UpdateVO) =>
  defHttp.request<<Entity>ResultVO>({ ...Api.Update, params });
export const remove = (ids: string[]) => defHttp.request<boolean>({ ...Api.Delete, params: ids });
```

> 写完接口要在后端「资源维护」里登记(方法 + URI),否则网关默认 403。见 `references/routing-permission.md`。

## 2. schema —— `src/views/iot/<域>/<entity>/<entity>.data.tsx`

```tsx
import { Ref } from 'vue';
import { BasicColumn, FormSchema } from '/@/components/Table';
import { useI18n } from '/@/hooks/web/useI18n';
import { ActionEnum } from '/@/enums/commonEnum';
import { FormSchemaExt } from '/@/api/thinglinks/common/formValidateService';
const { t } = useI18n();

export const columns = (): BasicColumn[] => [
  { title: t('...'), dataIndex: 'name' },
  { title: t('...'), dataIndex: 'status' },
];

export const searchFormSchema = (): FormSchema[] => [
  { field: 'name', label: t('...'), component: 'Input', colProps: { span: 8 } },
];

// 注意签名:views/iot 下 30/31 个都收 `_type`,用它区分新增/编辑(如编辑时禁改主键)
export const editFormSchema = (_type: Ref<ActionEnum>): FormSchema[] => [
  { field: 'id', label: 'id', component: 'Input', show: false },
  { field: 'name', label: t('...'), component: 'Input', required: true },
];

// 需要跨字段联动/动态校验时再加,签名固定 `(_)`
export const customFormSchemaRules = (_): Partial<FormSchemaExt>[] => [];
```

> 四个导出名是约定俗成的(`columns` / `searchFormSchema` / `editFormSchema` /
> `customFormSchemaRules`,卡片视图再加 `cardFields`),照抄别自创。

## 3. 列表 —— `src/views/iot/<域>/<entity>/index.vue`

```vue
<template>
  <PageWrapper dense contentFullHeight>
    <BasicTable @register="registerTable">
      <template #toolbar>
        <a-button
          type="primary"
          preIcon="ant-design:plus-outlined"
          v-hasAnyPermission="['<m>:<e>:add']"
          @click="openModal(true, { type: ActionEnum.ADD })"
        >
          {{ t('common.title.add') }}
        </a-button>
      </template>
      <template #bodyCell="{ column, record }">
        <template v-if="column.dataIndex === 'action'">
          <TableAction
            :actions="[
              {
                tooltip: t('common.title.edit'),
                icon: 'ant-design:edit-outlined',
                auth: '<m>:<e>:edit',
                onClick: () => openModal(true, { record, type: ActionEnum.EDIT }),
              },
              {
                tooltip: t('common.title.delete'),
                icon: 'ant-design:delete-outlined',
                color: 'error',
                auth: '<m>:<e>:delete',
                popConfirm: { title: t('common.tips.confirmDelete'), confirm: () => handleDelete(record) },
              },
            ]"
            :stopButtonPropagation="true"
          />
        </template>
      </template>
    </BasicTable>
    <EditModal @register="registerModal" @success="reload" />
  </PageWrapper>
</template>

<script lang="ts" setup>
  import { PageWrapper } from '/@/components/Page';
  import { BasicTable, useTable, TableAction } from '/@/components/Table';
  import { useModal } from '/@/components/Modal';
  import { useI18n } from '/@/hooks/web/useI18n';
  import { ActionEnum } from '/@/enums/commonEnum';
  import { handleFetchParams } from '/@/utils/thinglinks/common';
  import { columns, searchFormSchema } from './<entity>.data';
  import { page, remove } from '/@/api/iot/<域>/<entity>';
  import EditModal from './Edit.vue';

  defineOptions({ name: '<菜单显示名>' }); // keep-alive 缓存用,和资源表一致
  const { t } = useI18n();
  const [registerModal, { openModal }] = useModal();
  const [registerTable, { reload }] = useTable({
    api: page,
    columns: columns(),
    formConfig: { labelWidth: 120, schemas: searchFormSchema(), autoSubmitOnEnter: true },
    beforeFetch: handleFetchParams, // 搜索表单 → PageParams{ model, current, size, … }
    useSearchForm: true,
    showTableSetting: true,
    bordered: true,
    rowKey: 'id',
    actionColumn: { width: 160, title: t('common.column.action'), dataIndex: 'action' },
  });
  async function handleDelete(record: Recordable) {
    await remove([record.id]);
    reload();
  }
</script>
```

> `Edit.vue` = `BasicModal` + `BasicForm`:`useModalInner` 拿 `type/record` → `setFieldsValue`,提交前 `validate()` → `type === EDIT ? update : save`,`emit('success')` 关弹窗刷列表。权限点 `<m>:<e>:add` 与接口登记见 `references/routing-permission.md`。
