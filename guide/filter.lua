-- Print-only mapping of what pandoc has no LaTeX for.
if not FORMAT:match("latex") then return {} end

function Div(el)
  if el.classes:includes("depth") then
    local out = { pandoc.RawBlock("latex", "\\begin{depthbox}") }
    for _, block in ipairs(el.content) do
      if block.t == "Header" then
        local title = pandoc.utils.stringify(block)
        table.insert(out, pandoc.RawBlock("latex", "{\\sffamily\\bfseries\\large " .. title .. "}\\par"))
      else
        table.insert(out, block)
      end
    end
    table.insert(out, pandoc.RawBlock("latex", "\\end{depthbox}"))
    return out
  end
end

-- Tables are short: set them as one unbreakable block instead of pandoc's longtable.
local function tabular(el)
  local tex = pandoc.write(pandoc.Pandoc({ el }), "latex")
  tex = tex:gsub("\\begin{longtable}%[%]", "\\begin{tabular}")
  tex = tex:gsub("\\endhead%s*\\bottomrule\\noalign{}%s*\\endlastfoot", "")
  tex = tex:gsub("\\end{longtable}", "\\bottomrule\\end{tabular}")
  return pandoc.RawBlock("latex", "{\\small\\sffamily\\begin{center}\n" .. tex .. "\n\\end{center}}")
end

-- A shell or BASIC command block.
function CodeBlock(el)
  return pandoc.RawBlock("latex",
    "\\begin{commandbox}\n\\begin{Verbatim}\n" .. el.text .. "\n\\end{Verbatim}\n\\end{commandbox}")
end

-- A heading that introduces a table starts on a page that has room for both.
function Pandoc(doc)
  local out = {}
  for i, block in ipairs(doc.blocks) do
    local after = doc.blocks[i + 1]
    local introduced = after and (after.t == "Table" or (after.t == "Para" and doc.blocks[i + 2] and doc.blocks[i + 2].t == "Table"))
    local table_block = introduced and (after.t == "Table" and after or doc.blocks[i + 2])
    if block.t == "Header" and block.level > 1 and table_block then
      local rows = 0
      for _, body in ipairs(table_block.bodies) do rows = rows + #body.body end
      table.insert(out, pandoc.RawBlock("latex", "\\needspace{" .. (rows * 7 + 30) .. "mm}"))
    end
    table.insert(out, block)
  end
  for i, block in ipairs(out) do
    if block.t == "Table" then out[i] = tabular(block) end
  end
  doc.blocks = out
  return doc
end

-- A link to another part of the book also names the page.
function Link(el)
  if el.target:sub(1, 1) == "#" then
    return { el, pandoc.RawInline("latex", "~(page~\\pageref{" .. el.target:sub(2) .. "})") }
  end
end
