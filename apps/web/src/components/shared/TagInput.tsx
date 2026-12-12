import { useState } from 'react'
import type { Ref } from 'react'
import { X } from 'lucide-react'
import { asciiLowerTag } from '@loom/contracts/tags'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { splitTagInput } from './tag-input'
import type { AddTagResult } from './tag-input'

export interface TagInputProps {
  /** 输入框与帮助、错误文案共用的 id 前缀，如 `account-form-tags`。 */
  id: string
  tags: string[]
  tagInput: string
  error: string | null
  inputRef: Ref<HTMLInputElement>
  /** 已有标签候选；加载失败时显示重试入口。 */
  suggestions: { name: string }[] | undefined
  queryError: boolean
  onRetry: () => void
  /** 把一个新标签并入已选列表；规范化规则由调用方注入。 */
  addTag: (values: string[], value: string) => AddTagResult
  onChange: (tags: string[], tagInput: string) => void
  onTagsChange: (tags: string[]) => void
  onTagInputChange: (tagInput: string) => void
  onErrorChange: (error: string | null) => void
}

/**
 * 标签输入：已选标签以可移除的块展示，输入框支持回车确认、逗号分隔批量确认、
 * 退格移除末尾标签；候选按钮只显示与当前输入匹配且未选中的标签。
 */
export function TagInput({
  id,
  tags,
  tagInput,
  error,
  inputRef,
  suggestions,
  queryError,
  onRetry,
  addTag,
  onChange,
  onTagsChange,
  onTagInputChange,
  onErrorChange,
}: TagInputProps) {
  const [composing, setComposing] = useState(false)

  const confirmTag = (value: string) => {
    const result = addTag(tags, value)
    if (result.error) {
      onErrorChange(result.error)
      return false
    }
    onChange(result.tags, '')
    onErrorChange(null)
    return true
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>标签</Label>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/50">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground"
          >
            <span className="break-all">{tag}</span>
            <button
              type="button"
              className="-mr-0.5 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
              aria-label={`移除标签 ${tag}`}
              onClick={() => onTagsChange(tags.filter((item) => item !== tag))}
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </span>
        ))}
        <Input
          ref={inputRef}
          id={id}
          value={tagInput}
          maxLength={80}
          className="h-8 min-w-24 flex-1 border-0 px-1 shadow-none focus-visible:ring-0 sm:h-7"
          placeholder={tags.length ? '添加标签…' : '输入标签，回车确认'}
          aria-describedby={`${id}-help ${id}-error`}
          aria-autocomplete="list"
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onChange={(event) => {
            const { confirmed, remainder } = splitTagInput(event.target.value)
            if (confirmed.length) {
              let nextTags = tags
              for (const tag of confirmed) {
                const result = addTag(nextTags, tag)
                if (result.error) {
                  onErrorChange(result.error)
                  onTagInputChange(event.target.value)
                  return
                }
                nextTags = result.tags
              }
              onChange(nextTags, remainder)
              onErrorChange(null)
            } else {
              onTagInputChange(event.target.value)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !composing && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (tagInput.trim()) confirmTag(tagInput)
            } else if (event.key === 'Backspace' && !tagInput && tags.length) {
              onTagsChange(tags.slice(0, -1))
            }
          }}
        />
      </div>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        最多 10 个标签，每个最多 20 个字符。输入逗号或回车确认。
      </p>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {queryError ? (
        <div className="flex items-center gap-2 text-xs text-destructive" role="alert">
          <span>已有标签加载失败。</span>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => void onRetry()}
          >
            重试
          </Button>
        </div>
      ) : suggestions?.length ? (
        <div className="flex flex-wrap gap-1.5" aria-label="已有标签建议">
          {suggestions
            .filter(
              ({ name }) => name.includes(asciiLowerTag(tagInput.trim())) && !tags.includes(name),
            )
            .slice(0, 8)
            .map(({ name }) => (
              <button
                key={name}
                type="button"
                className="min-h-8 touch-manipulation rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground sm:min-h-0 sm:rounded-md sm:px-2"
                onClick={() => confirmTag(name)}
              >
                {name}
              </button>
            ))}
        </div>
      ) : null}
    </div>
  )
}
