// import React, { useEffect, useMemo, useState } from "react"
// import axios from "axios"
// import { format } from "date-fns"
// import { useParams } from "react-router-dom"
// import CollapsibleSidebar from "@/components/dashboard_component/CollapsibleSidebar"
// import { ChevronDown, Download, Maximize, Minimize, } from "lucide-react"
// import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@radix-ui/react-tooltip"
// import { Card, CardContent } from "@/components/ui/card"
// import { FacebookLogo, GoogleLogo, ShopifyLogo } from "@/data/logo.tsx"
// import { useSelector } from "react-redux"
// import type { RootState } from "@/store"
// import { Button } from "@/components/ui/button"
// import { DatePickerWithRange } from "@/components/dashboard_component/DatePickerWithRange"
// import HelpDeskModal from "@/components/dashboard_component/HelpDeskModal"
// import type { ITooltipHeaderProps, IMonthlyAggregate } from "@/interfaces/index"
// import Loader from "@/components/dashboard_component/loader"
// import { baseURL } from "@/data/constant"
// import DataBuilding from "./components/DataBuilding"
// import { formatCurrency as formatCurrencyUtil } from '@/utils/currency'
// import HeaderNotificationDropdown from "@/components/dashboard_component/HeaderNotificationDropdown"


// export const formatCurrency = (amount: number, currencyCode: string = 'USD'): string => {
//   return formatCurrencyUtil(amount, currencyCode);
// };

// function TooltipHeader({
//   title,
//   tooltip,
//   colSpan = 1,
//   rowSpan,
//   isSubHeader = false,
//   isImportant = false,
//   isFirstInSection = false, // Add this new prop
// }: Readonly<ITooltipHeaderProps & { isImportant?: boolean; isFirstInSection?: boolean }>) {
//   return (
//     <th
//       className={`
//         ${isSubHeader ? "text-xs font-medium" : "font-semibold text-sm"}
//         text-center whitespace-nowrap p-2
//         ${isSubHeader ? "bg-slate-100" : "bg-slate-200"}
//         ${isImportant ? "bg-blue-50 !font-bold text-blue-800" : ""}
//         relative overflow-hidden
//         ${!isSubHeader ? "sticky top-0 z-10" : ""}
//         font-inter border-b border-r border-slate-300
//         ${isFirstInSection ? "border-l-2 border-l-slate-300 shadow-sm" : ""}
//       `}
//       colSpan={colSpan}
//       rowSpan={rowSpan}
//     >
//       <TooltipProvider>
//         <Tooltip>
//           <TooltipTrigger asChild>
//             <span
//               className={`
//                 flex items-center justify-center gap-1 cursor-help
//                 ${isImportant ? "text-blue-800" : ""}
//               `}
//             >
//               {isImportant && <span className="text-blue-500">●</span>}
//               {title}
//             </span>
//           </TooltipTrigger>
//           <TooltipContent className="mb-3 z-20 w-fit">
//             <div className="text-gray-700 bg-white p-2 rounded-md text-sm border shadow-lg max-w-fit">
//               {isImportant && <div className="font-semibold text-blue-600 mb-1">Key Metric</div>}
//               {tooltip}
//             </div>
//           </TooltipContent>
//         </Tooltip>
//       </TooltipProvider>
//     </th>
//   )
// }

// // Excel-like cell component
// function Cell({
//   children,
//   isNumeric = false,
//   isHeader = false,
//   isSticky = false,
//   isExpanded = false,
//   isImportant = false,
//   isFirstInSection = false, // Add this new prop
//   className = "",
// }: {
//   children?: React.ReactNode
//   isNumeric?: boolean
//   isHeader?: boolean
//   isSticky?: boolean
//   isExpanded?: boolean
//   isImportant?: boolean
//   isFirstInSection?: boolean
//   className?: string
// }) {
//   return (
//     <td
//       className={`
//         border-b border-r border-slate-200
//         ${isNumeric ? "text-right font-roboto tabular-nums" : "text-left"} 
//         ${isHeader ? "font-medium font-dm-sans" : ""}
//         ${isSticky ? "sticky z-10" : ""}
//         ${isExpanded ? "bg-blue-50/30" : "bg-white hover:bg-slate-50/80"}
//         ${isSticky && isExpanded ? "bg-blue-50/30" : ""}
//         ${isImportant ? "font-semibold text-blue-700" : ""}
//         ${isFirstInSection ? "border-l-2 border-l-slate-300 shadow-sm" : ""}
//         transition-colors
//         ${className}
//       `}
//     >
//       {children}
//     </td>
//   )
// }

// export const ExcelMetricsPage: React.FC = () => {
//   const [metricsData, setMetricsData] = useState<IMonthlyAggregate[]>([])
//   const [loading, setLoading] = useState<boolean>(true)
//   const [error, setError] = useState<string | null>(null)
//   const [isFullScreen, setIsFullScreen] = useState<boolean>(false)
//   const [currency, setCurrency] = useState<string>('USD')
//   const dateFrom = useSelector((state: RootState) => state.date.from)
//   const dateTo = useSelector((state: RootState) => state.date.to)
//   const [expandedMonths, setExpandedMonths] = useState<string[]>([])
//   const { brandId } = useParams()
//   const selectedBrandId = useSelector((state: RootState) => state.brand.selectedBrandId)
//   const brandName = useSelector(
//     (state: RootState) => state.brand.brands.find((brand) => brand._id === selectedBrandId)?.name,
//   )

//   const date = useMemo(
//     () => ({
//       from: dateFrom,
//       to: dateTo,
//     }),
//     [dateFrom, dateTo],
//   )

//   const startDate = date?.from ? format(date.from, "yyyy-MM-dd") : ""
//   const endDate = date?.to ? format(date.to, "yyyy-MM-dd") : ""

//   const toggleFullScreen = () => {
//     setIsFullScreen(!isFullScreen)
//   }

//   const getTableHeight = () => {
//     if (isFullScreen) {
//       return "h-screen"
//     }
//     return "h-full"
//   }

//   useEffect(() => {
//     const fetchData = async () => {
//       setLoading(true)
//       setError(null)
//       try {
//         const queryParams: Record<string, string> = {}

//         if (startDate) queryParams.startDate = startDate
//         if (endDate) queryParams.endDate = endDate

//         // Fetch currency first
//         const currencyResponse = await axios.get(`${baseURL}/api/brands/currency/${brandId}`, {
//           withCredentials: true,
//         })
//         setCurrency(currencyResponse.data)

//         // Then fetch metrics data
//         const reportResponse = await axios.get(`${baseURL}/api/report/${brandId}`, {
//           params: queryParams,
//           withCredentials: true,
//         })
//         const metricsData: IMonthlyAggregate[] = reportResponse.data.data
//         setMetricsData(metricsData)
//       } catch (err) {
//         console.error(err)
//         const message =
//           axios.isAxiosError(err) && err.response?.data?.message ? err.response.data.message : "Something went wrong"
//         setError(message)
//       } finally {
//         setLoading(false)
//       }
//     }
//     // fetchData()
//   }, [brandId, startDate, endDate, baseURL])

//   const toggleMonth = (monthYear: string) => {
//     setExpandedMonths((prev) => (prev.includes(monthYear) ? prev.filter((m) => m !== monthYear) : [...prev, monthYear]))
//   }

//   const formatCurrency = (value: number) => {
//     return formatCurrencyUtil(value, currency);
//   }

//   // Format number without currency symbol (for Meta, Google, and Meta + Google sections)
//   const formatNumber = (value: number) => {
//     return new Intl.NumberFormat('en-US', {
//       minimumFractionDigits: 2,
//       maximumFractionDigits: 2
//     }).format(value);
//   }

//   const formatPercentage = (value: number) => {
//     return `${value.toFixed(2)}`
//   }

//   const processedData = useMemo(() => {
//     const safeDivide = (numerator: number, denominator: number) => (denominator ? numerator / denominator : 0)

//     return metricsData.map((monthData: IMonthlyAggregate) => {
//       const processedDailyMetrics = monthData.dailyMetrics.map((daily) => ({
//         ...daily,
//         metaROAS: safeDivide(daily.metaRevenue, daily.metaSpend),
//         googleSales: (daily.googleSpend) * (daily.googleROAS),
//         adSales: (daily.totalSpend) * (daily.grossROI || 0),
//         ROI: safeDivide(daily.totalSales, daily.totalSpend),
//       }))

//       const metaSales = processedDailyMetrics.reduce((sum, daily) => sum + (daily.metaRevenue || 0), 0)
//       const googleSales = processedDailyMetrics.reduce((sum, daily) => sum + daily.googleSales, 0)
//       const totalAdSales = metaSales + googleSales || 0

//       return {
//         ...monthData,
//         metaSales,
//         googleSales,
//         totalAdSales,
//         metaROAS: safeDivide(metaSales, monthData.metaSpend),
//         googleROAS: safeDivide(googleSales, monthData.googleSpend),
//         grossROI: safeDivide(totalAdSales, monthData.totalSpend),
//         netROI: safeDivide(monthData.shopifySales, monthData.totalSpend),
//         ROI: safeDivide(monthData.totalSales, monthData.totalSpend),
//         dailyMetrics: processedDailyMetrics,
//       }
//     })
//   }, [metricsData])

//   useMemo(() => {
//     if (!processedData.length) return null

//     const totalSales = processedData.reduce((sum, month) => sum + month.totalSales, 0)
//     const totalSpend = processedData.reduce((sum, month) => sum + month.totalSpend, 0)
//     const totalROI = totalSpend ? totalSales / totalSpend : 0
//     const metaSpend = processedData.reduce((sum, month) => sum + month.metaSpend, 0)
//     const googleSpend = processedData.reduce((sum, month) => sum + month.googleSpend, 0)
//     const metaSales = processedData.reduce((sum, month) => sum + month.metaSales, 0)
//     const googleSales = processedData.reduce((sum, month) => sum + month.googleSales, 0)
//     const metaROAS = metaSpend ? metaSales / metaSpend : 0
//     const googleROAS = googleSpend ? googleSales / googleSpend : 0

//     return {
//       totalSales,
//       totalSpend,
//       totalROI,
//       metaSpend,
//       googleSpend,
//       metaSales,
//       googleSales,
//       metaROAS,
//       googleROAS,
//     }
//   }, [processedData])

//   const renderTable = (): React.ReactNode => {
//     if (error) {
//       return <div className="rounded-lg bg-red-50 p-4 text-red-600 border border-red-200">{error}</div>
//     }

//     return (
//       <div className="border rounded-lg shadow-sm overflow-hidden bg-white h-full flex flex-col font-karla">
//         <div className={`${getTableHeight()} overflow-auto flex-1`}>
//           <table className="w-full border-collapse font-inter">
//             <thead className="sticky top-0 z-20">
//               <tr>
//                 <th className="w-10 sticky left-0 z-30 bg-slate-200 border-b border-r border-slate-300" rowSpan={2} />
//                 <th
//                   className="sticky left-[40px] z-20 text-center whitespace-nowrap p-2 font-semibold text-sm bg-slate-200 border-b border-r border-slate-300 border-l-2 border-l-slate-300 "
//                   rowSpan={2}
//                 >
//                   Date
//                 </th>
//                 <TooltipHeader
//                   title="Shopify (Actual Sales Data)"
//                   tooltip="Shopify Metrics"
//                   colSpan={3}
//                   isFirstInSection={true}
//                 />
//                 <TooltipHeader title="Meta + Google" tooltip="Meta + Google" colSpan={3} isFirstInSection={true} />
//                 <TooltipHeader
//                   title="Meta (Facebook & Instagram Ads)"
//                   tooltip="Meta Metrics"
//                   colSpan={3}
//                   isFirstInSection={true}
//                 />
//                 <TooltipHeader title="Google Ads" tooltip="Google Metrics" colSpan={3} isFirstInSection={true} />
//               </tr>
//               <tr>
//                 {/* <TooltipHeader
//                   title="Net Sales"
//                   tooltip="Net Sales = Gross Sales - Discount"
//                   isSubHeader
//                   isFirstInSection={true}
//                 />
//                 <TooltipHeader
//                   title="Net ROI"
//                   tooltip="Net ROI = Net Sales / Total Spend"
//                   isSubHeader
//                   isImportant={true}
//                 /> */}
//                 <TooltipHeader title="Total Sales" tooltip="Total Sales" isSubHeader isFirstInSection={true} />
//                 <TooltipHeader title="Total Returns" tooltip="Net Returns + Shipping Returned + Return Fees + Taxes Returned" isSubHeader />
//                 <TooltipHeader
//                   title="ROAS"
//                   tooltip="ROAS = Total Sales / Total Spend"
//                   isSubHeader
//                   isImportant={true}
//                 />
//                 <TooltipHeader
//                   title="Spend"
//                   tooltip="Total Spent = Meta Spent + Google Spent"
//                   isSubHeader
//                   isFirstInSection={true}
//                 />
//                 <TooltipHeader title="Sales" tooltip="Sales = (MetaSales + GoogleSales)" isSubHeader />
//                 <TooltipHeader
//                   title="ROI"
//                   tooltip="ROI = (MetaSales + GoogleSales)/ Total Spent"
//                   isSubHeader
//                   isImportant={true}
//                 />
//                 <TooltipHeader title="Spend" tooltip="Meta Spent" isSubHeader isFirstInSection={true} />
//                 <TooltipHeader title="Sales" tooltip="Meta Sales = Meta Spent * Meta ROAS" isSubHeader />
//                 <TooltipHeader title="ROAS" tooltip="Meta ROAS" isSubHeader isImportant={true} />
//                 <TooltipHeader title="Spend" tooltip="Google Spent" isSubHeader isFirstInSection={true} />
//                 <TooltipHeader title="Sales" tooltip="Google Sales = Google Spent * Google ROAS" isSubHeader />
//                 <TooltipHeader title="ROAS" tooltip="Google ROAS" isSubHeader isImportant={true} />
//               </tr>
//             </thead>
//             <tbody>
//               {processedData.map((monthData: any) => {
//                 const monthYear = `${monthData.year}-${monthData.month.toString().padStart(2, "0")}`
//                 const isExpanded = expandedMonths.includes(monthYear)
//                 return (
//                   <React.Fragment key={monthYear}>
//                     <tr
//                       className={`
//                         ${isExpanded ? "bg-blue-50" : "bg-white hover:bg-slate-50/80"} 
//                         cursor-pointer transition-colors 
//                       `}
//                       onClick={() => toggleMonth(monthYear)}
//                     >
//                       <Cell isSticky isExpanded={isExpanded} className="w-10 px-2 py-2 sticky left-0">
//                         <div
//                           className={`
//                             w-6 h-6 rounded-full flex items-center justify-center
//                             transition-all duration-300 transform
//                             ${isExpanded ? "rotate-180 bg-blue-500" : "bg-blue-100 hover:bg-blue-200"}
//                           `}
//                         >
//                           <ChevronDown className={`w-4 h-4 ${isExpanded ? "text-white" : "text-blue-500"}`} />
//                         </div>
//                       </Cell>
//                       <Cell
//                         isHeader
//                         isSticky
//                         isExpanded={isExpanded}
//                         className="sticky left-[40px] px-3 py-2.5 whitespace-nowrap bg-slate-50/80 text-sm border-l-2 border-l-slate-300 "
//                       >
//                         {format(new Date(monthData.year, monthData.month - 1), "MMM yyyy")}
//                       </Cell>
//                       {/* <Cell
//                         isNumeric
//                         isExpanded={isExpanded}
//                         className="px-3 py-2.5 font-medium text-sm"
//                         isFirstInSection={true}
//                       >
//                         {formatCurrency(monthData.shopifySales)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} isImportant className="px-3 py-2.5 text-sm">
//                         {formatPercentage(monthData.netROI)}
//                       </Cell> */}
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 font-medium text-sm" isFirstInSection={true}>
//                         {formatCurrency(monthData.totalSales)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 text-sm">
//                         {formatCurrency(monthData.refundAmount)}
//                       </Cell>

//                       <Cell isNumeric isExpanded={isExpanded} isImportant className="px-3 py-2.5 text-sm">
//                         {formatPercentage(monthData.ROI)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 text-sm" isFirstInSection={true}>
//                         {formatNumber(monthData.totalSpend)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 text-sm">
//                         {formatNumber(monthData.totalAdSales)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} isImportant className="px-3 py-2.5 text-sm">
//                         {formatPercentage(monthData.grossROI)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 text-sm" isFirstInSection={true}>
//                         {formatNumber(monthData.metaSpend)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 text-sm">
//                         {formatNumber(monthData.metaSales)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} isImportant className="px-3 py-2.5 text-sm">
//                         {formatPercentage(monthData.metaROAS)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 text-sm" isFirstInSection={true}>
//                         {formatNumber(monthData.googleSpend)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} className="px-3 py-2.5 text-sm">
//                         {formatNumber(monthData.googleSales)}
//                       </Cell>
//                       <Cell isNumeric isExpanded={isExpanded} isImportant className="px-3 py-2.5 text-sm">
//                         {formatPercentage(monthData.googleROAS)}
//                       </Cell>
//                     </tr>
//                     {isExpanded &&
//                       monthData.dailyMetrics.map((daily: any) => (
//                         <tr key={daily._id} className="bg-slate-50/50 hover:bg-slate-100/50 transition-colors">
//                           <Cell isSticky className="w-10 px-2 py-1.5 sticky left-0 bg-slate-50/50" />
//                           <Cell
//                             isSticky
//                             className="sticky left-[40px] px-3 py-1.5 text-xs text-gray-600 bg-slate-50/80 border-l-2 border-l-slate-300 "
//                           >
//                             {format(new Date(daily.date), "dd/MM/yyyy")}
//                           </Cell>
//                           {/* <Cell isNumeric className="px-3 py-1.5 text-xs" isFirstInSection={true}>
//                             {formatCurrency(daily.shopifySales)}
//                           </Cell>
//                           <Cell isNumeric isImportant className="px-3 py-1.5 text-xs">
//                             {formatPercentage(daily.netROI)}
//                           </Cell> */}
//                           <Cell isNumeric className="px-3 py-1.5 text-xs" isFirstInSection={true}>
//                             {formatCurrency(daily.totalSales)}
//                           </Cell>
//                           <Cell isNumeric className="px-3 py-1.5 text-xs">
//                             {formatCurrency(daily.refundAmount)}
//                           </Cell>

//                           <Cell isNumeric isImportant className="px-3 py-1.5 text-xs">
//                             {formatPercentage(daily.ROI)}
//                           </Cell>
//                           <Cell isNumeric className="px-3 py-1.5 text-xs" isFirstInSection={true}>
//                             {formatNumber(daily.totalSpend)}
//                           </Cell>
//                           <Cell isNumeric className="px-3 py-1.5 text-xs">
//                             {formatNumber(daily.adSales)}
//                           </Cell>
//                           <Cell isNumeric isImportant className="px-3 py-1.5 text-xs">
//                             {formatPercentage(daily.grossROI)}
//                           </Cell>
//                           <Cell isNumeric className="px-3 py-1.5 text-xs" isFirstInSection={true}>
//                             {formatNumber(daily.metaSpend)}
//                           </Cell>
//                           <Cell isNumeric className="px-3 py-1.5 text-xs">
//                             {formatNumber(daily.metaRevenue)}
//                           </Cell>
//                           <Cell isNumeric isImportant className="px-3 py-1.5 text-xs">
//                             {formatPercentage(daily.metaROAS)}
//                           </Cell>
//                           <Cell isNumeric className="px-3 py-1.5 text-xs" isFirstInSection={true}>
//                             {formatNumber(daily.googleSpend)}
//                           </Cell>
//                           <Cell isNumeric className="px-3 py-1.5 text-xs">
//                             {formatNumber(daily.googleSales)}
//                           </Cell>
//                           <Cell isNumeric isImportant className="px-3 py-1.5 text-xs">
//                             {formatPercentage(daily.googleROAS)}
//                           </Cell>
//                         </tr>
//                       ))}
//                   </React.Fragment>
//                 )
//               })}
//             </tbody>
//           </table>
//         </div>
//       </div>
//     )
//   }

//   const handleExport = () => {
//     try {
//       if (!processedData || !processedData.length) {
//         // Visible feedback if there is no data to export
//         window.alert("No metrics data available to export for the selected date range.")
//         return
//       }

//       const headers = [
//         "Level",
//         "Month",
//         "Date",
//         "Total Sales",
//         "Refund Amount",
//         "ROI",
//         "Total Spend",
//         "Total Ad Sales",
//         "Gross ROI",
//         "Meta Spend",
//         "Meta Sales",
//         "Meta ROAS",
//         "Google Spend",
//         "Google Sales",
//         "Google ROAS",
//       ]

//       const rows: (string | number)[][] = []

//       processedData.forEach((monthData: any) => {
//         const monthLabel = format(new Date(monthData.year, monthData.month - 1), "MMM yyyy")

//         // Monthly summary row
//         rows.push([
//           "Month",
//           monthLabel,
//           "",
//           monthData.totalSales ?? 0,
//           monthData.refundAmount ?? 0,
//           monthData.ROI ?? 0,
//           monthData.totalSpend ?? 0,
//           monthData.totalAdSales ?? 0,
//           monthData.grossROI ?? 0,
//           monthData.metaSpend ?? 0,
//           monthData.metaSales ?? 0,
//           monthData.metaROAS ?? 0,
//           monthData.googleSpend ?? 0,
//           monthData.googleSales ?? 0,
//           monthData.googleROAS ?? 0,
//         ])

//         // Daily rows
//         monthData.dailyMetrics.forEach((daily: any) => {
//           rows.push([
//             "Day",
//             monthLabel,
//             format(new Date(daily.date), "dd/MM/yyyy"),
//             daily.totalSales ?? 0,
//             daily.refundAmount ?? 0,
//             daily.ROI ?? 0,
//             daily.totalSpend ?? 0,
//             daily.adSales ?? 0,
//             daily.grossROI ?? 0,
//             daily.metaSpend ?? 0,
//             daily.metaRevenue ?? 0,
//             daily.metaROAS ?? 0,
//             daily.googleSpend ?? 0,
//             daily.googleSales ?? 0,
//             daily.googleROAS ?? 0,
//           ])
//         })
//       })

//       const escapeCell = (value: string | number) => {
//         const str = String(value ?? "")
//         // Escape quotes and wrap in quotes so Excel parses correctly
//         const escaped = str.replace(/"/g, '""')
//         return `"${escaped}"`
//       }

//       const csvBody =
//         [headers, ...rows]
//           .map((row) => row.map(escapeCell).join(","))
//           .join("\r\n")

//       // Add BOM so Excel (especially on Windows) detects UTF-8 correctly
//       const csvContent = `\uFEFF${csvBody}`

//       const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
//       const url = URL.createObjectURL(blob)

//       const link = document.createElement("a")
//       const fromPart = startDate || "start"
//       const toPart = endDate || "end"
//       link.href = url
//       link.download = `monthly-ad-metrics-${brandName ?? "brand"}-${fromPart}-to-${toPart}.csv`
//       document.body.appendChild(link)
//       link.click()
//       document.body.removeChild(link)
//       URL.revokeObjectURL(url)
//     } catch (err) {
//       console.error("Failed to export metrics CSV", err)
//       window.alert("Something went wrong while exporting. Please check the console for details.")
//     }
//   }

//   const renderContent = () => {
//     if (loading) return <Loader isLoading={loading} />
//     if (error === "No metrics data available yet. Please try again later.") return <DataBuilding />
//     return (
//       <div className="flex-1 h-screen overflow-hidden bg-slate-100 flex flex-col">
//         <div className="p-3 flex-1 flex flex-col min-h-0">
//           {/* Combined Date Controls and Metrics Table Card */}
//           <Card
//             id="metrics-table"
//             className={`${isFullScreen ? "fixed inset-0 z-50 m-0 rounded-none" : ""} shadow-md flex-1 flex flex-col min-h-0`}
//           >
//             <CardContent className="p-2 md:p-3 flex-1 flex flex-col min-h-0">
//               {/* Date and Controls Section */}
//               <div className="flex flex-col md:flex-row items-start md:items-center justify-between mb-3 gap-4 flex-shrink-0">
//                 <div className="flex flex-col md:flex-row items-start md:items-center gap-4">
//                   <h2 className="lg:text-xl text-lg font-semibold text-slate-800">Cross-Platform Performance</h2>
//                   <div className="lg:flex hidden flex-row gap-3 items-center">
//                     <ShopifyLogo width={20} height={20} />
//                     <FacebookLogo width={20} height={20} />
//                     <GoogleLogo width={20} height={20} />
//                   </div>
//                 </div>
//                 <div className="flex flex-row items-center gap-3">
//                   <DatePickerWithRange
//                     defaultDate={{
//                       from: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
//                       to: new Date(),
//                     }}
//                   />
//                   <Button onClick={toggleFullScreen} size="icon" variant="outline" className="bg-white md:flex hidden">
//                     {isFullScreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
//                   </Button>
//                   <Button onClick={handleExport} variant="outline" size="sm" className="gap-2 bg-white">
//                     <Download className="h-4 w-4" />
//                     <span className="lg:block hidden">Export</span>
//                   </Button>
//                   <HeaderNotificationDropdown />
//                 </div>
//               </div>

//               {/* Metrics Table */}
//               <div className="flex-1 overflow-hidden min-h-0">
//                 {renderTable()}
//               </div>
//             </CardContent>
//           </Card>
//         </div>
//       </div>
//     )
//   }

//   return (
//     <div className="flex h-screen bg-gray-100">
//       <CollapsibleSidebar />
//       <div className="flex-1 h-screen overflow-auto">
//         {renderContent()}
//       </div>
//       <HelpDeskModal />
//     </div>
//   )
// }


// ABOVE ORIGINAL CODE

import React, { useEffect, useMemo, useState } from "react"
import axios from "axios"
import * as XLSX from "xlsx-js-style"
import { format } from "date-fns"
import { useParams } from "react-router-dom"
import CollapsibleSidebar from "@/components/dashboard_component/CollapsibleSidebar"
import { ChevronDown, Download, Maximize, Minimize, Shield } from "lucide-react"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@radix-ui/react-tooltip"
import { Card, CardContent } from "@/components/ui/card"
import { FacebookLogo, GoogleLogo, ShopifyLogo } from "@/data/logo.tsx"
import { useSelector } from "react-redux"
import type { RootState } from "@/store"
import { Button } from "@/components/ui/button"
import { DatePickerWithRange } from "@/components/dashboard_component/DatePickerWithRange"
import HelpDeskModal from "@/components/dashboard_component/HelpDeskModal"
import type { ITooltipHeaderProps, IMonthlyAggregate, IDailyOrderBreakdown } from "@/interfaces/index"
import Loader from "@/components/dashboard_component/loader"
import { baseURL } from "@/data/constant"
import DataBuilding from "./components/DataBuilding"
import { formatCurrency as formatCurrencyUtil } from '@/utils/currency'
import HeaderNotificationDropdown from "@/components/dashboard_component/HeaderNotificationDropdown"
import { getSocket } from "@/services/socketService"
import { useSocketConnection } from "@/hooks/useSocketConnection"


export const formatCurrency = (amount: number, currencyCode: string = 'USD'): string => {
  return formatCurrencyUtil(amount, currencyCode);
};

// Shopify's OrderCancelReason enum, rendered for people. Anything unrecognised
// falls back to title-cased raw value rather than being hidden, so a value
// Shopify adds later still shows up instead of silently disappearing.
const CANCEL_REASON_LABELS: Record<string, string> = {
  CUSTOMER: "Customer",
  DECLINED: "Payment declined",
  FRAUD: "Fraud",
  INVENTORY: "Out of stock",
  OTHER: "Other",
  STAFF: "Staff error",
}

/** GoKwik's RTO verdict, written onto the Shopify order as a tag. */
const RISK_TAG_PATTERN = /(?:^|[^a-z])(low|medium|high)[\s_-]*risk(?![a-z])/i

const RISK_CHIP_STYLES: Record<string, string> = {
  High: "bg-red-100 text-red-700 border-red-200",
  Medium: "bg-amber-100 text-amber-800 border-amber-200",
  Low: "bg-emerald-100 text-emerald-700 border-emerald-200",
}

/** The order's other tags, with the risk one dropped so it isn't shown twice. */
export const otherOrderTags = (tags?: string[], riskLevel?: string | null): string[] =>
  (tags ?? []).filter((tag) => !(riskLevel && RISK_TAG_PATTERN.test(tag)))

export const formatCancelReason = (reason: string | null): string | null => {
  if (!reason) return null
  return CANCEL_REASON_LABELS[reason] ?? reason.charAt(0) + reason.slice(1).toLowerCase()
}

function TooltipHeader({
  title,
  tooltip,
  colSpan = 1,
  rowSpan,
  isSubHeader = false,
  isImportant = false,
  isFirstInSection = false,
}: Readonly<ITooltipHeaderProps & { isImportant?: boolean; isFirstInSection?: boolean }>) {
  return (
    <th
      className={`
        ${isSubHeader ? "text-xs font-medium" : "font-semibold text-xs sm:text-sm"}
        text-center whitespace-nowrap p-1.5 sm:p-2
        ${isSubHeader ? "bg-slate-100" : "bg-slate-200"}
        ${isImportant ? "bg-blue-50 !font-bold text-blue-800" : ""}
        relative overflow-hidden
        ${!isSubHeader ? "sticky top-0 z-10" : ""}
        font-inter border-b border-r border-slate-300
        ${isFirstInSection ? "border-l-2 border-l-slate-300 shadow-sm" : ""}
      `}
      colSpan={colSpan}
      rowSpan={rowSpan}
    >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={`
                flex items-center justify-center gap-1 cursor-help
                ${isImportant ? "text-blue-800" : ""}
              `}
            >
              {isImportant && <span className="text-blue-500">●</span>}
              {title}
            </span>
          </TooltipTrigger>
          <TooltipContent className="mb-3 z-20 w-fit">
            <div className="text-gray-700 bg-white p-2 rounded-md text-xs sm:text-sm border shadow-lg max-w-fit">
              {isImportant && <div className="font-semibold text-blue-600 mb-1">Key Metric</div>}
              {tooltip}
            </div>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </th>
  )
}

// Excel-like cell component
function Cell({
  children,
  isNumeric = false,
  isHeader = false,
  isSticky = false,
  isExpanded = false,
  isImportant = false,
  isFirstInSection = false,
  className = "",
}: {
  children?: React.ReactNode
  isNumeric?: boolean
  isHeader?: boolean
  isSticky?: boolean
  isExpanded?: boolean
  isImportant?: boolean
  isFirstInSection?: boolean
  className?: string
}) {
  return (
    <td
      className={`
        border-b border-r border-slate-200
        ${isNumeric ? "text-right font-roboto tabular-nums" : "text-left"} 
        ${isHeader ? "font-medium font-dm-sans" : ""}
        ${isSticky ? "sticky z-10" : ""}
        ${isExpanded ? "bg-blue-50/30" : "bg-white hover:bg-slate-50/80"}
        ${isSticky && isExpanded ? "bg-blue-50/30" : ""}
        ${isImportant ? "font-semibold text-blue-700" : ""}
        ${isFirstInSection ? "border-l-2 border-l-slate-300 shadow-sm" : ""}
        transition-colors
        ${className}
      `}
    >
      {children}
    </td>
  )
}

export const ExcelMetricsPage: React.FC = () => {
  const [metricsData, setMetricsData] = useState<IMonthlyAggregate[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string | null>(null)
  const [isFullScreen, setIsFullScreen] = useState<boolean>(false)
  const [isWeeklyUpdateRunning, setIsWeeklyUpdateRunning] = useState<boolean>(false)
  const [currency, setCurrency] = useState<string>('USD')
  const dateFrom = useSelector((state: RootState) => state.date.from)
  const dateTo = useSelector((state: RootState) => state.date.to)
  const [expandedMonths, setExpandedMonths] = useState<string[]>([])
  const [expandedDays, setExpandedDays] = useState<string[]>([])
  const [salesCampaignsOnly, setSalesCampaignsOnly] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [breakdowns, setBreakdowns] = useState<Record<string, IDailyOrderBreakdown>>({})
  const [breakdownLoading, setBreakdownLoading] = useState<string[]>([])
  const [breakdownErrors, setBreakdownErrors] = useState<Record<string, string>>({})
  const { brandId } = useParams()
  const selectedBrandId = useSelector((state: RootState) => state.brand.selectedBrandId)
  const brandName = useSelector(
    (state: RootState) => state.brand.brands.find((brand) => brand._id === selectedBrandId)?.name,
  )

  const date = useMemo(
    () => ({
      from: dateFrom,
      to: dateTo,
    }),
    [dateFrom, dateTo],
  )

  const startDate = date?.from ? format(date.from, "yyyy-MM-dd") : ""
  const endDate = date?.to ? format(date.to, "yyyy-MM-dd") : ""

  const isOver37Months = useMemo(() => {
    if (dateFrom) {
      const diffTime = new Date().getTime() - new Date(dateFrom).getTime();
      const diffMonths = diffTime / (1000 * 60 * 60 * 24 * 30.44);
      return diffMonths > 37.1;
    }
    return false;
  }, [dateFrom]);

  // Ensure socket connection exists (for notifications)
  useSocketConnection();

  // Listen for weekly update batch notifications
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleBatchPayload = (payload: any) => {
      if (payload?.type !== 'metrics-batch') return;
      const event = payload?.data?.event;
      if (event === 'started') setIsWeeklyUpdateRunning(true);
      if (event === 'completed') setIsWeeklyUpdateRunning(false);
    };

    socket.on('user-notification', handleBatchPayload);
    socket.on('brand-notification', handleBatchPayload);
    return () => {
      socket.off('user-notification', handleBatchPayload);
      socket.off('brand-notification', handleBatchPayload);
    };
  }, []);

  const toggleFullScreen = () => {
    setIsFullScreen(!isFullScreen)
  }

  const getTableHeight = () => {
    if (isFullScreen) {
      return "h-screen"
    }
    return "h-full"
  }

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true)
      setError(null)
      try {
        const queryParams: Record<string, string> = {}

        if (startDate) queryParams.startDate = startDate
        if (endDate) queryParams.endDate = endDate

        // Fetch currency first
        const currencyResponse = await axios.get(`${baseURL}/api/brands/currency/${brandId}`, {
          withCredentials: true,
        })
        setCurrency(currencyResponse.data)

        // Then fetch metrics data
        const reportResponse = await axios.get(`${baseURL}/api/report/${brandId}`, {
          params: queryParams,
          withCredentials: true,
        })
        const metricsData: IMonthlyAggregate[] = reportResponse.data.data
        setMetricsData(metricsData)
      } catch (err) {
        console.error(err)
        const message =
          axios.isAxiosError(err) && err.response?.data?.message ? err.response.data.message : "Something went wrong"
        setError(message)
      } finally {
        setLoading(false)
      }
    }
    fetchData()
  }, [brandId, startDate, endDate, baseURL])

  const toggleMonth = (monthYear: string) => {
    setExpandedMonths((prev) => (prev.includes(monthYear) ? prev.filter((m) => m !== monthYear) : [...prev, monthYear]))
  }

  // A daily metric's UTC date, as YYYY-MM-DD. Used as the identity of a row:
  // it is unique within a brand, and it matches how AdMetrics stores `date`
  // (UTC midnight), so it doubles as the query parameter for the breakdown.
  // Deliberately not derived from the local-time render, which would shift the
  // day for viewers west of UTC and request the wrong date.
  const getDayKey = (isoDate: string) => new Date(isoDate).toISOString().slice(0, 10)

  const toggleDay = async (dayKey: string) => {
    const isOpen = expandedDays.includes(dayKey)
    setExpandedDays((prev) => (isOpen ? prev.filter((d) => d !== dayKey) : [...prev, dayKey]))
    if (isOpen || breakdowns[dayKey] || breakdownLoading.includes(dayKey)) return

    setBreakdownLoading((prev) => [...prev, dayKey])
    setBreakdownErrors((prev) => {
      const next = { ...prev }
      delete next[dayKey]
      return next
    })
    try {
      const response = await axios.get(`${baseURL}/api/report/${brandId}/orders`, {
        params: { date: dayKey },
        withCredentials: true,
      })
      setBreakdowns((prev) => ({ ...prev, [dayKey]: response.data.data }))
    } catch (err) {
      const message =
        axios.isAxiosError(err) && err.response?.data?.message
          ? err.response.data.message
          : "Could not load the order breakdown."
      setBreakdownErrors((prev) => ({ ...prev, [dayKey]: message }))
    } finally {
      setBreakdownLoading((prev) => prev.filter((d) => d !== dayKey))
    }
  }

  const formatCurrency = (value: number) => {
    return formatCurrencyUtil(value, currency);
  }

  // Format number without currency symbol (for Meta, Google, and Meta + Google sections)
  const formatNumber = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  }

  const formatPercentage = (value: number) => {
    return `${value.toFixed(2)}`
  }

  const processedData = useMemo(() => {
    const safeDivide = (numerator: number, denominator: number) => (denominator ? numerator / denominator : 0)

    return metricsData.map((monthData: IMonthlyAggregate) => {
      const processedDailyMetrics = monthData.dailyMetrics.map((daily) => {
        const googleSales = (daily.googleSpend) * (daily.googleROAS)

        if (!salesCampaignsOnly) {
          return {
            ...daily,
            metaROAS: safeDivide(daily.metaRevenue, daily.metaSpend),
            googleSales,
            adSales: (daily.totalSpend) * (daily.grossROI || 0),
            ROI: safeDivide(daily.totalSales, daily.totalSpend),
          }
        }

        // Sales-objective campaigns only. Meta's two figures narrow, so
        // everything derived from Meta spend is recomputed rather than reused:
        // the stored grossROI and totalSpend were calculated across all
        // campaigns and would be wrong against a narrowed spend.
        const metaSpend = daily.metaSalesSpend ?? 0
        const metaRevenue = daily.metaSalesRevenue ?? 0
        const totalSpend = metaSpend + (daily.googleSpend || 0)
        const adSales = metaRevenue + googleSales

        return {
          ...daily,
          metaSpend,
          metaRevenue,
          totalSpend,
          googleSales,
          adSales,
          metaROAS: safeDivide(metaRevenue, metaSpend),
          grossROI: safeDivide(adSales, totalSpend),
          ROI: safeDivide(daily.totalSales, totalSpend),
        }
      })

      const metaSales = processedDailyMetrics.reduce((sum, daily) => sum + (daily.metaRevenue || 0), 0)
      const googleSales = processedDailyMetrics.reduce((sum, daily) => sum + daily.googleSales, 0)
      const totalAdSales = metaSales + googleSales || 0

      const metaSpend = salesCampaignsOnly ? (monthData.metaSalesSpend ?? 0) : monthData.metaSpend
      const totalSpend = salesCampaignsOnly
        ? metaSpend + (monthData.googleSpend || 0)
        : monthData.totalSpend

      return {
        ...monthData,
        metaSpend,
        totalSpend,
        metaSales,
        googleSales,
        totalAdSales,
        metaROAS: safeDivide(metaSales, metaSpend),
        googleROAS: safeDivide(googleSales, monthData.googleSpend),
        grossROI: safeDivide(totalAdSales, totalSpend),
        netROI: safeDivide(monthData.shopifySales, totalSpend),
        ROI: safeDivide(monthData.totalSales, totalSpend),
        dailyMetrics: processedDailyMetrics,
      }
    })
  }, [metricsData, salesCampaignsOnly])

  useMemo(() => {
    if (!processedData.length) return null

    const totalSales = processedData.reduce((sum, month) => sum + month.totalSales, 0)
    const totalSpend = processedData.reduce((sum, month) => sum + month.totalSpend, 0)
    const totalROI = totalSpend ? totalSales / totalSpend : 0
    const metaSpend = processedData.reduce((sum, month) => sum + month.metaSpend, 0)
    const googleSpend = processedData.reduce((sum, month) => sum + month.googleSpend, 0)
    const metaSales = processedData.reduce((sum, month) => sum + month.metaSales, 0)
    const googleSales = processedData.reduce((sum, month) => sum + month.googleSales, 0)
    const metaROAS = metaSpend ? metaSales / metaSpend : 0
    const googleROAS = googleSpend ? googleSales / googleSpend : 0

    return {
      totalSales,
      totalSpend,
      totalROI,
      metaSpend,
      googleSpend,
      metaSales,
      googleSales,
      metaROAS,
      googleROAS,
    }
  }, [processedData])

  const renderTable = (): React.ReactNode => {
    if (error) {
      return <div className="rounded-lg bg-red-50 p-4 text-red-600 border border-red-200 text-sm">{error}</div>
    }

    return (
      <div className="border rounded-lg shadow-sm overflow-hidden bg-white h-full flex flex-col font-karla">
        {/* Scroll hint for mobile */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border-b border-slate-200 sm:hidden flex-shrink-0">
          <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h8M8 12h8M8 17h4" />
          </svg>
          <span className="text-xs text-slate-400">Scroll horizontally to see all columns</span>
        </div>

        <div className={`${getTableHeight()} overflow-auto flex-1`}>
          {/* min-w ensures table never collapses — allows horizontal scroll on small screens */}
          <table className="w-full min-w-[900px] border-collapse font-inter">
            <thead className="sticky top-0 z-20">
              <tr>
                <th className="w-8 sm:w-10 sticky left-0 z-30 bg-slate-200 border-b border-r border-slate-300" rowSpan={2} />
                <th
                  className="sticky left-[32px] sm:left-[40px] z-20 text-center whitespace-nowrap p-1.5 sm:p-2 font-semibold text-xs sm:text-sm bg-slate-200 border-b border-r border-slate-300 border-l-2 border-l-slate-300"
                  rowSpan={2}
                >
                  Date
                </th>
                <TooltipHeader
                  title="Shopify (Actual Sales Data)"
                  tooltip="Shopify Metrics"
                  colSpan={3}
                  isFirstInSection={true}
                />
                <TooltipHeader
                  title={salesCampaignsOnly ? "Meta (Sales) + Google" : "Meta + Google"}
                  tooltip={
                    salesCampaignsOnly
                      ? "Meta restricted to Sales-objective campaigns, combined with all Google Ads campaigns"
                      : "Meta + Google"
                  }
                  colSpan={3}
                  isFirstInSection={true}
                />
                <TooltipHeader
                  title={
                    salesCampaignsOnly
                      ? "Meta \u2014 Sales campaigns only"
                      : "Meta (Facebook & Instagram Ads)"
                  }
                  tooltip={
                    salesCampaignsOnly
                      ? "Only campaigns whose objective is Sales (OUTCOME_SALES, and the pre-ODAX CONVERSIONS and PRODUCT_CATALOG_SALES)"
                      : "Meta Metrics"
                  }
                  colSpan={3}
                  isFirstInSection={true}
                />
                <TooltipHeader title="Google Ads" tooltip="Google Metrics" colSpan={3} isFirstInSection={true} />
              </tr>
              <tr>
                <TooltipHeader title="Total Sales" tooltip="Total Sales" isSubHeader isFirstInSection={true} />
                <TooltipHeader title="Total Returns" tooltip="Net Returns + Shipping Returned + Return Fees + Taxes Returned" isSubHeader />
                <TooltipHeader
                  title="ROAS"
                  tooltip="ROAS = Total Sales / Total Spend"
                  isSubHeader
                  isImportant={true}
                />
                <TooltipHeader
                  title="Spend"
                  tooltip="Total Spent = Meta Spent + Google Spent"
                  isSubHeader
                  isFirstInSection={true}
                />
                <TooltipHeader title="Sales" tooltip="Sales = (MetaSales + GoogleSales)" isSubHeader />
                <TooltipHeader
                  title="ROI"
                  tooltip="ROI = (MetaSales + GoogleSales)/ Total Spent"
                  isSubHeader
                  isImportant={true}
                />
                <TooltipHeader title="Spend" tooltip="Meta Spent" isSubHeader isFirstInSection={true} />
                <TooltipHeader title="Sales" tooltip="Meta Sales = Meta Spent * Meta ROAS" isSubHeader />
                <TooltipHeader title="ROAS" tooltip="Meta ROAS" isSubHeader isImportant={true} />
                <TooltipHeader title="Spend" tooltip="Google Spent" isSubHeader isFirstInSection={true} />
                <TooltipHeader title="Sales" tooltip="Google Sales = Google Spent * Google ROAS" isSubHeader />
                <TooltipHeader title="ROAS" tooltip="Google ROAS" isSubHeader isImportant={true} />
              </tr>
            </thead>
            <tbody>
              {processedData.map((monthData: any, index: number) => {
                const monthYear = `${monthData.year}-${monthData.month.toString().padStart(2, "0")}`
                const isExpanded = expandedMonths.includes(monthYear)
                return (
                  <React.Fragment key={monthYear + index.toString()}>
                    <tr
                      className={`
                        ${isExpanded ? "bg-blue-50" : "bg-white hover:bg-slate-50/80"} 
                        cursor-pointer transition-colors 
                      `}
                      onClick={() => toggleMonth(monthYear)}
                    >
                      <Cell isSticky isExpanded={isExpanded} className="w-8 sm:w-10 px-1.5 sm:px-2 py-1.5 sm:py-2 sticky left-0">
                        <div
                          className={`
                            w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center
                            transition-all duration-300 transform
                            ${isExpanded ? "rotate-180 bg-blue-500" : "bg-blue-100 hover:bg-blue-200"}
                          `}
                        >
                          <ChevronDown className={`w-3 h-3 sm:w-4 sm:h-4 ${isExpanded ? "text-white" : "text-blue-500"}`} />
                        </div>
                      </Cell>
                      <Cell
                        isHeader
                        isSticky
                        isExpanded={isExpanded}
                        className="sticky left-[32px] sm:left-[40px] px-2 sm:px-3 py-2 sm:py-2.5 whitespace-nowrap bg-slate-50/80 text-xs sm:text-sm border-l-2 border-l-slate-300"
                      >
                        {format(new Date(monthData.year, monthData.month - 1), "MMM yyyy")}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 font-medium text-xs sm:text-sm" isFirstInSection={true}>
                        {formatCurrency(monthData.totalSales)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatCurrency(monthData.refundAmount)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} isImportant className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatPercentage(monthData.ROI)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm" isFirstInSection={true}>
                        {formatNumber(monthData.totalSpend)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatNumber(monthData.totalAdSales)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} isImportant className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatPercentage(monthData.grossROI)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm" isFirstInSection={true}>
                        {formatNumber(monthData.metaSpend)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatNumber(monthData.metaSales)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} isImportant className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatPercentage(monthData.metaROAS)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm" isFirstInSection={true}>
                        {formatNumber(monthData.googleSpend)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatNumber(monthData.googleSales)}
                      </Cell>
                      <Cell isNumeric isExpanded={isExpanded} isImportant className="px-2 sm:px-3 py-2 sm:py-2.5 text-xs sm:text-sm">
                        {formatPercentage(monthData.googleROAS)}
                      </Cell>
                    </tr>
                    {isExpanded &&
                      monthData.dailyMetrics.map((daily: any) => {
                        const dayKey = getDayKey(daily.date)
                        const dayOrderCount: number = daily.orderCount ?? 0
                        const dayCancelledCount: number = daily.cancelledCount ?? 0
                        const hasBreakdown = dayOrderCount > 0
                        const isDayExpanded = expandedDays.includes(dayKey)
                        const breakdown = breakdowns[dayKey]
                        const isBreakdownLoading = breakdownLoading.includes(dayKey)
                        const breakdownError = breakdownErrors[dayKey]

                        return (
                        <React.Fragment key={dayKey}>
                        <tr className="bg-slate-50/50 hover:bg-slate-100/50 transition-colors">
                          <Cell isSticky className="w-8 sm:w-10 px-1.5 sm:px-2 py-1 sm:py-1.5 sticky left-0 bg-slate-50/50">
                            {hasBreakdown && (
                              <button
                                type="button"
                                aria-label={`${isDayExpanded ? "Hide" : "Show"} the ${dayOrderCount} order${dayOrderCount === 1 ? "" : "s"} behind ${format(new Date(daily.date), "dd/MM/yyyy")}`}
                                aria-expanded={isDayExpanded}
                                onClick={() => toggleDay(dayKey)}
                                className={`
                                  w-4 h-4 sm:w-5 sm:h-5 rounded-full flex items-center justify-center mx-auto
                                  transition-all duration-300 transform
                                  ${isDayExpanded ? "rotate-180 bg-amber-500" : "bg-amber-100 hover:bg-amber-200"}
                                `}
                              >
                                <ChevronDown className={`w-2.5 h-2.5 sm:w-3 sm:h-3 ${isDayExpanded ? "text-white" : "text-amber-600"}`} />
                              </button>
                            )}
                          </Cell>
                          <Cell
                            isSticky
                            className="sticky left-[32px] sm:left-[40px] px-2 sm:px-3 py-1 sm:py-1.5 text-xs text-gray-600 bg-slate-50/80 border-l-2 border-l-slate-300"
                          >
                            <span className="flex items-center gap-1.5">
                              {format(new Date(daily.date), "dd/MM/yyyy")}
                              {hasBreakdown && (
                                <button
                                  type="button"
                                  onClick={() => toggleDay(dayKey)}
                                  title="Show the orders behind this day's total sales"
                                  className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-semibold hover:bg-amber-200 transition-colors whitespace-nowrap"
                                >
                                  {dayOrderCount} order{dayOrderCount === 1 ? "" : "s"}
                                  {dayCancelledCount > 0 && ` · ${dayCancelledCount} cancelled`}
                                </button>
                              )}
                            </span>
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs" isFirstInSection={true}>
                            {formatCurrency(daily.totalSales)}
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatCurrency(daily.refundAmount)}
                          </Cell>
                          <Cell isNumeric isImportant className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatPercentage(daily.ROI)}
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs" isFirstInSection={true}>
                            {formatNumber(daily.totalSpend)}
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatNumber(daily.adSales)}
                          </Cell>
                          <Cell isNumeric isImportant className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatPercentage(daily.grossROI)}
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs" isFirstInSection={true}>
                            {formatNumber(daily.metaSpend)}
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatNumber(daily.metaRevenue)}
                          </Cell>
                          <Cell isNumeric isImportant className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatPercentage(daily.metaROAS)}
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs" isFirstInSection={true}>
                            {formatNumber(daily.googleSpend)}
                          </Cell>
                          <Cell isNumeric className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatNumber(daily.googleSales)}
                          </Cell>
                          <Cell isNumeric isImportant className="px-2 sm:px-3 py-1 sm:py-1.5 text-xs">
                            {formatPercentage(daily.googleROAS)}
                          </Cell>
                        </tr>
                        {isDayExpanded && (
                          <tr className="bg-amber-50/40">
                            <td colSpan={14} className="px-0 py-0 border-b border-amber-200">
                              <div className="px-4 sm:px-10 py-3">
                                <div className="text-[11px] font-semibold text-amber-800 mb-2">
                                  Orders placed on {format(new Date(daily.date), "dd/MM/yyyy")}
                                  <span className="font-normal text-amber-700">
                                    {" "}&mdash; every order counted against this date, including cancellations, which are
                                    deducted here rather than on the date they were cancelled
                                  </span>
                                </div>

                                {isBreakdownLoading && (
                                  <div className="text-xs text-amber-700 py-2">Loading orders&hellip;</div>
                                )}

                                {breakdownError && (
                                  <div className="text-xs text-red-600 py-2">{breakdownError}</div>
                                )}

                                {breakdown && !isBreakdownLoading && !breakdownError && (
                                  <>
                                    {breakdown.riskCounts &&
                                      breakdown.orderCount > breakdown.riskCounts.untagged && (
                                        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-amber-900/80">
                                          <span className="font-medium">GoKwik risk:</span>
                                          {(["High", "Medium", "Low"] as const).map((level) => {
                                            const count =
                                              breakdown.riskCounts![level.toLowerCase() as "high" | "medium" | "low"]
                                            return count > 0 ? (
                                              <span
                                                key={level}
                                                className={`px-1.5 py-0.5 rounded border font-medium ${RISK_CHIP_STYLES[level]}`}
                                              >
                                                {count} {level.toLowerCase()}
                                              </span>
                                            ) : null
                                          })}
                                          {breakdown.riskCounts.untagged > 0 && (
                                            <span
                                              className="text-gray-500"
                                              title="No risk tag on these orders — placed outside the GoKwik checkout, or synced before tags were stored"
                                            >
                                              {breakdown.riskCounts.untagged} untagged
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    <div className="overflow-x-auto">
                                      <table className="w-full max-w-3xl text-xs">
                                        <thead>
                                          <tr className="text-left text-amber-900/70">
                                            <th className="font-medium py-1 pr-4">Order</th>
                                            <th className="font-medium py-1 pr-4">Risk</th>
                                            <th className="font-medium py-1 pr-4">Status</th>
                                            <th className="font-medium py-1 pr-4 text-right">Order amount</th>
                                            <th className="font-medium py-1 text-right">Refunded</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {breakdown.orders.map((order) => (
                                            <tr key={order.orderId} className="border-t border-amber-200/60">
                                              <td className="py-1 pr-4 font-medium text-gray-700 whitespace-nowrap align-top">
                                                {order.orderNumber}
                                                {otherOrderTags(order.tags, order.riskLevel).length > 0 && (
                                                  <div className="mt-0.5 flex flex-wrap gap-1 max-w-[12rem] whitespace-normal">
                                                    {otherOrderTags(order.tags, order.riskLevel).map((tag) => (
                                                      <span
                                                        key={tag}
                                                        className="px-1 py-0.5 rounded bg-gray-100 text-gray-600 text-[10px] font-normal"
                                                      >
                                                        {tag}
                                                      </span>
                                                    ))}
                                                  </div>
                                                )}
                                              </td>
                                              <td className="py-1 pr-4 align-top">
                                                {order.riskLevel ? (
                                                  <span
                                                    className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap ${
                                                      RISK_CHIP_STYLES[order.riskLevel] ??
                                                      "bg-gray-100 text-gray-600 border-gray-200"
                                                    }`}
                                                  >
                                                    {order.riskLevel} risk
                                                  </span>
                                                ) : (
                                                  <span className="text-gray-400">&mdash;</span>
                                                )}
                                              </td>
                                              <td className="py-1 pr-4 text-gray-600 align-top">
                                                {order.cancelledAt ? (
                                                  <div className="max-w-[18rem]">
                                                    <div className="text-amber-700 whitespace-nowrap">
                                                      Cancelled {format(new Date(order.cancelledAt), "dd/MM/yyyy")}
                                                      {formatCancelReason(order.cancelReason) && (
                                                        <span className="text-amber-900/70">
                                                          {" "}&middot; {formatCancelReason(order.cancelReason)}
                                                        </span>
                                                      )}
                                                    </div>
                                                    {order.cancellationNote && (
                                                      <div className="mt-0.5 text-[11px] italic text-gray-500 whitespace-normal break-words">
                                                        &ldquo;{order.cancellationNote}&rdquo;
                                                      </div>
                                                    )}
                                                  </div>
                                                ) : (
                                                  <span className="text-gray-400">&mdash;</span>
                                                )}
                                              </td>
                                              <td className="py-1 pr-4 text-right text-gray-700 align-top">
                                                {formatCurrency(order.amount)}
                                              </td>
                                              <td className="py-1 text-right align-top">
                                                {order.refunded > 0 ? (
                                                  <span className="text-gray-700">{formatCurrency(order.refunded)}</span>
                                                ) : order.cancelledAt ? (
                                                  <span
                                                    className="text-amber-700 font-medium"
                                                    title="Cancelled, but Shopify holds no refund record for this order, so nothing was deducted from sales"
                                                  >
                                                    {formatCurrency(0)}
                                                  </span>
                                                ) : (
                                                  <span className="text-gray-400">{formatCurrency(0)}</span>
                                                )}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                        <tfoot>
                                          <tr className="border-t-2 border-amber-300 font-semibold text-gray-800">
                                            <td className="py-1 pr-4 whitespace-nowrap" colSpan={3}>
                                              Total ({breakdown.orderCount} order{breakdown.orderCount === 1 ? "" : "s"}
                                              {breakdown.cancelledCount > 0 && `, ${breakdown.cancelledCount} cancelled`})
                                            </td>
                                            <td className="py-1 pr-4 text-right">{formatCurrency(breakdown.grossAmount)}</td>
                                            <td className="py-1 text-right">{formatCurrency(breakdown.refundedAmount)}</td>
                                          </tr>
                                        </tfoot>
                                      </table>
                                    </div>

                                    <div className="mt-3 pt-2 border-t border-amber-300 max-w-3xl">
                                      <div className="text-[11px] font-semibold text-amber-800 mb-1">
                                        How Total Sales for this day is calculated
                                      </div>
                                      <div className="text-xs text-gray-700 font-mono">
                                        {formatCurrency(breakdown.grossAmount)}
                                        <span className="text-gray-500"> (order amounts) </span>
                                        &minus; {formatCurrency(breakdown.refundedAmount)}
                                        <span className="text-gray-500"> (refunded) </span>= {" "}
                                        <span className="font-bold text-gray-900">{formatCurrency(breakdown.netSales)}</span>
                                      </div>
                                      {Math.abs(breakdown.netSales - breakdown.storedTotalSales) >= 0.01 && (
                                        <div className="mt-1 text-[11px] text-red-600">
                                          This does not match the {formatCurrency(breakdown.storedTotalSales)} shown in the row
                                          above. The day was most likely last synced before per-order detail was recorded &mdash;
                                          re-sync this date to reconcile.
                                        </div>
                                      )}
                                    </div>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                        </React.Fragment>
                        )
                      })}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  const handleExport = async () => {
    if (exporting) return

    try {
      if (!processedData || !processedData.length) {
        window.alert("No metrics data available to export for the selected date range.")
        return
      }

      setExporting(true)

      // Pull every day's orders in one request. Calling the per-day endpoint
      // once per date would be hundreds of round trips over a long range.
      let breakdownDays: IDailyOrderBreakdown[] = []
      let breakdownFailed = false
      try {
        const dayKeys = processedData
          .flatMap((m: any) => m.dailyMetrics.map((d: any) => getDayKey(d.date)))
          .sort()
        if (dayKeys.length) {
          const response = await axios.get(`${baseURL}/api/report/${brandId}/orders/range`, {
            params: { startDate: dayKeys[0], endDate: dayKeys[dayKeys.length - 1] },
            withCredentials: true,
          })
          breakdownDays = response.data?.data?.days ?? []
        }
      } catch (err) {
        // The metrics sheet is still worth exporting without the breakdown.
        console.error("Could not load the order breakdown for export", err)
        breakdownFailed = true
      }

      const metricsHeaders = [
        "Level",
        "Month",
        "Date",
        "Total Sales",
        "Refund Amount",
        "ROI",
        "Total Spend",
        "Total Ad Sales",
        "Gross ROI",
        "Meta Spend",
        "Meta Sales",
        "Meta ROAS",
        "Google Spend",
        "Google Sales",
        "Google ROAS",
        "Orders",
        "Cancelled Orders",
        "High Risk",
        "Medium Risk",
        "Low Risk",
        "Order Amounts",
        "Refunded",
        "Order Amounts - Refunded",
      ]

      const byDate = new Map(breakdownDays.map((day) => [getDayKey(day.date), day]))
      const metricsRows: (string | number)[][] = []

      processedData.forEach((monthData: any) => {
        const monthLabel = format(new Date(monthData.year, monthData.month - 1), "MMM yyyy")

        metricsRows.push([
          "Month",
          monthLabel,
          "",
          monthData.totalSales ?? 0,
          monthData.refundAmount ?? 0,
          monthData.ROI ?? 0,
          monthData.totalSpend ?? 0,
          monthData.totalAdSales ?? 0,
          monthData.grossROI ?? 0,
          monthData.metaSpend ?? 0,
          monthData.metaSales ?? 0,
          monthData.metaROAS ?? 0,
          monthData.googleSpend ?? 0,
          monthData.googleSales ?? 0,
          monthData.googleROAS ?? 0,
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
        ])

        monthData.dailyMetrics.forEach((daily: any) => {
          const day = byDate.get(getDayKey(daily.date))
          metricsRows.push([
            "Day",
            monthLabel,
            format(new Date(daily.date), "dd/MM/yyyy"),
            daily.totalSales ?? 0,
            daily.refundAmount ?? 0,
            daily.ROI ?? 0,
            daily.totalSpend ?? 0,
            daily.adSales ?? 0,
            daily.grossROI ?? 0,
            daily.metaSpend ?? 0,
            daily.metaRevenue ?? 0,
            daily.metaROAS ?? 0,
            daily.googleSpend ?? 0,
            daily.googleSales ?? 0,
            daily.googleROAS ?? 0,
            day?.orderCount ?? "",
            day?.cancelledCount ?? "",
            day?.riskCounts?.high ?? "",
            day?.riskCounts?.medium ?? "",
            day?.riskCounts?.low ?? "",
            day?.grossAmount ?? "",
            day?.refundedAmount ?? "",
            // The arithmetic the dashboard panel shows; equals Total Sales
            day?.netSales ?? "",
          ])
        })
      })

      const orderHeaders = [
        "Date",
        "Order",
        "Risk",
        "Tags",
        "Status",
        "Cancelled On",
        "Cancel Reason",
        "Cancellation Note",
        "Order Amount",
        "Refunded",
      ]

      const orderRows: (string | number)[][] = []
      breakdownDays.forEach((day) => {
        const dayLabel = format(new Date(day.date), "dd/MM/yyyy")

        day.orders.forEach((order) => {
          orderRows.push([
            dayLabel,
            order.orderNumber,
            order.riskLevel ?? "",
            otherOrderTags(order.tags, order.riskLevel).join(", "),
            order.cancelledAt ? "Cancelled" : "Active",
            order.cancelledAt ? format(new Date(order.cancelledAt), "dd/MM/yyyy") : "",
            formatCancelReason(order.cancelReason) ?? "",
            order.cancellationNote ?? "",
            order.amount ?? 0,
            order.refunded ?? 0,
          ])
        })

        // Per-day totals and the calculation they feed, so the sheet reconciles
        // with Total Sales without the reader redoing the sum.
        const riskParts = day.riskCounts
          ? (["high", "medium", "low"] as const)
              .filter((level) => day.riskCounts![level] > 0)
              .map((level) => `${day.riskCounts![level]} ${level} risk`)
          : []

        orderRows.push([
          dayLabel,
          `Total (${[
            `${day.orderCount} orders`,
            `${day.cancelledCount} cancelled`,
            ...riskParts,
          ].join(", ")})`,
          "",
          "",
          "",
          "",
          "",
          "Order amounts - refunded = total sales",
          day.grossAmount,
          day.refundedAmount,
        ])
        orderRows.push(["", "", "", "", "", "", "", "Total sales for this day", day.netSales, ""])
        orderRows.push([])
      })

      const workbook = XLSX.utils.book_new()

      const metricsSheet = XLSX.utils.aoa_to_sheet([metricsHeaders, ...metricsRows])
      metricsSheet["!cols"] = metricsHeaders.map((header) => ({ wch: Math.max(12, header.length + 2) }))
      XLSX.utils.book_append_sheet(workbook, metricsSheet, "Metrics")

      if (orderRows.length) {
        const ordersSheet = XLSX.utils.aoa_to_sheet([orderHeaders, ...orderRows])
        ordersSheet["!cols"] = [
          { wch: 12 }, { wch: 34 }, { wch: 10 }, { wch: 28 }, { wch: 10 },
          { wch: 14 }, { wch: 18 }, { wch: 50 }, { wch: 14 }, { wch: 14 },
        ]
        XLSX.utils.book_append_sheet(workbook, ordersSheet, "Order Breakdown")
      }

      const fromPart = startDate || "start"
      const toPart = endDate || "end"
      XLSX.writeFile(workbook, `monthly-ad-metrics-${brandName ?? "brand"}-${fromPart}-to-${toPart}.xlsx`)

      if (breakdownFailed) {
        window.alert(
          "Exported the metrics, but the order breakdown could not be loaded, so that sheet was left out."
        )
      } else if (!orderRows.length) {
        window.alert(
          "Exported the metrics. No per-order detail is recorded for these dates yet, so the Order Breakdown sheet was left out — re-sync the range to populate it."
        )
      }
    } catch (err) {
      console.error("Failed to export metrics", err)
      window.alert("Something went wrong while exporting. Please check the console for details.")
    } finally {
      setExporting(false)
    }
  }

  const renderContent = () => {
    if (loading) return <Loader isLoading={loading} />
    if (error === "No metrics data available yet. Please try again later.") return <DataBuilding />
    return (
      <div className="flex-1 min-h-0 overflow-hidden bg-slate-100 flex flex-col">
        {isWeeklyUpdateRunning && (
          <div className="px-2 sm:px-3 pt-2">
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
              <div className="text-sm font-medium">Weekly update is running</div>
              <div className="text-xs">
                We’re rebuilding metrics for all brands. This page will be available shortly.
              </div>
            </div>
          </div>
        )}
        <div className="p-2 sm:p-3 flex-1 flex flex-col min-h-0">
          {/* 37-Month Warning Banner */}
          {isOver37Months && (
            <div className="mb-4 bg-amber-50 border-l-4 border-amber-500 text-amber-900 rounded-lg shadow-sm p-4 relative overflow-hidden flex items-start gap-3 flex-shrink-0 animate-fade-up">
              <Shield className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold mb-1">
                  Data Range Notice
                </h3>
                <p className="text-sm text-amber-800">
                  You have selected a date older than 37 months. Meta limits historical data to 37 months, so your Meta metrics only reflect the last 37 months.
                </p>
              </div>
            </div>
          )}
          <Card
            id="metrics-table"
            className={`${isFullScreen ? "fixed inset-0 z-50 m-0 rounded-none" : ""} shadow-md flex-1 flex flex-col min-h-0`}
          >
            <CardContent className="p-2 sm:p-3 flex-1 flex flex-col min-h-0">
              {/* Header: stacks on mobile, row on sm+ */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-2 sm:mb-3 gap-2 sm:gap-4 flex-shrink-0">
                {/* Left: title + logos */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
                  <h2 className="text-base sm:text-lg lg:text-xl font-semibold text-slate-800 truncate">
                    Cross-Platform Performance
                  </h2>
                  <div className="lg:flex hidden flex-row gap-3 items-center">
                    <ShopifyLogo width={18} height={18} />
                    <FacebookLogo width={18} height={18} />
                    <GoogleLogo width={18} height={18} />
                  </div>
                </div>

                {/* Right: controls — wraps on very small screens */}
                <div className="flex flex-row flex-wrap items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={salesCampaignsOnly}
                    onClick={() => setSalesCampaignsOnly((prev) => !prev)}
                    title="Restrict the Meta columns to campaigns with the Sales objective, as the Objective filter does in Ads Manager. Google Ads is unaffected."
                    className={`
                      flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors flex-shrink-0
                      ${salesCampaignsOnly
                        ? "border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100"
                        : "border-gray-200 bg-white text-gray-600 hover:bg-slate-50"}
                    `}
                  >
                    <span
                      className={`
                        relative inline-flex h-3.5 w-6 flex-shrink-0 items-center rounded-full transition-colors
                        ${salesCampaignsOnly ? "bg-blue-500" : "bg-gray-300"}
                      `}
                    >
                      <span
                        className={`
                          inline-block h-2.5 w-2.5 transform rounded-full bg-white transition-transform
                          ${salesCampaignsOnly ? "translate-x-3" : "translate-x-0.5"}
                        `}
                      />
                    </span>
                    <span className="hidden sm:block whitespace-nowrap">Meta: Sales campaigns only</span>
                    <span className="sm:hidden whitespace-nowrap">Sales only</span>
                  </button>
                  <div className="flex-1 min-w-0">
                    <DatePickerWithRange
                      defaultDate={{
                        from: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
                        to: new Date(),
                      }}
                    />
                  </div>
                  {/* Fullscreen button hidden on mobile (not useful on small screens) */}
                  <Button
                    onClick={toggleFullScreen}
                    size="icon"
                    variant="outline"
                    className="bg-white flex flex-shrink-0"
                  >
                    {isFullScreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
                  </Button>
                  <Button
                    onClick={handleExport}
                    disabled={exporting}
                    variant="outline"
                    size="sm"
                    className="gap-1.5 bg-white flex-shrink-0"
                  >
                    <Download className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    <span className="hidden md:block text-sm">{exporting ? "Exporting…" : "Export"}</span>
                  </Button>
                  <span className="md:block hidden">
                    <HeaderNotificationDropdown />
                  </span>
                </div>
              </div>

              {/* Metrics Table */}
              <div className="flex-1 overflow-hidden min-h-0">
                {renderTable()}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen bg-gray-100">
      <CollapsibleSidebar />
      {/* flex-1 + min-w-0 ensures the content area doesn't overflow the sidebar */}
      <div className="flex-1 min-w-0 h-screen overflow-auto">
        {renderContent()}
      </div>
      <HelpDeskModal />
    </div>
  )
}
